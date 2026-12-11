import { resolveSecret } from '../store';
import type { ProviderInfo } from '../types';
import { providerInfo } from './registry';

// ─────────────────────────────────────────────────────────────────────────────
// Image-generation providers — FREE/FREE-TIER ONLY (paid providers removed).
// Pollinations (keyless) + Hugging Face free quota, then the built-in poster
// renderer. Generated images are used as BACKDROPS only: the real product photo
// is always composited on top unchanged (product accuracy rule).
// ─────────────────────────────────────────────────────────────────────────────

export interface ImageGenOutput {
  image: Buffer;
  note: string;
  watermarkNote: string;
}

export type AspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9';

/** Pollinations — free image API, NO key needed (official nologo param for API output). */
export async function pollinationsImage(prompt: string, aspectRatio: AspectRatio = '1:1'): Promise<ImageGenOutput> {
  const dims: Record<AspectRatio, { width: number; height: number }> = {
    '1:1': { width: 1024, height: 1024 },
    '3:4': { width: 896, height: 1152 },
    '4:3': { width: 1152, height: 896 },
    '9:16': { width: 768, height: 1344 },
    '16:9': { width: 1344, height: 768 },
  };
  const d = dims[aspectRatio];
  const url =
    `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}` +
    `?width=${d.width}&height=${d.height}&nologo=true&model=flux&seed=${Math.floor(Math.random() * 1e6)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`Pollinations image error ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error('Pollinations returned no usable image data');
  return {
    image: buf,
    note: 'Pollinations (free, no key)',
    watermarkNote: 'No watermark on API output (official nologo parameter)',
  };
}

/** Hugging Face Inference — free quota on open image models (FLUX.1-schnell). */
export async function hfImage(prompt: string, aspectRatio: AspectRatio = '1:1'): Promise<ImageGenOutput> {
  const key = await resolveSecret('HF_API_KEY');
  if (!key) throw new Error('HF_API_KEY not configured');
  void aspectRatio;
  const endpoints = [
    'https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell',
    'https://api-inference.huggingface.co/models/black-forest-labs/FLUX.1-schnell',
  ];
  let lastErr = '';
  for (const endpoint of endpoints) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputs: prompt, parameters: { num_inference_steps: 4 } }),
      signal: AbortSignal.timeout(90000),
    });
    if (res.status === 404) {
      lastErr = `endpoint ${endpoint} not available`;
      continue;
    }
    if (!res.ok) throw new Error(`HF image error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as { error?: string };
      throw new Error(`HF image: ${data.error ?? 'unexpected JSON response'}`);
    }
    return {
      image: Buffer.from(await res.arrayBuffer()),
      note: 'Hugging Face FLUX.1-schnell (free quota)',
      watermarkNote: 'No watermark (FLUX.1-schnell is Apache-2.0)',
    };
  }
  throw new Error(`HF image: ${lastErr}`);
}

export const IMAGE_RUNNERS: { id: string; run: (prompt: string, aspectRatio: AspectRatio) => Promise<ImageGenOutput> }[] = [
  { id: 'pollinations-image', run: pollinationsImage },
  { id: 'hf-image', run: hfImage },
];

export function imageProviderInfo(id: string): ProviderInfo {
  const info = providerInfo(id);
  if (!info) throw new Error(`Unknown image provider ${id}`);
  return info;
}
