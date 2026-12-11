import { resolveSecret } from '../store';
import type { ProviderInfo } from '../types';
import { providerInfo } from './registry';

// ─────────────────────────────────────────────────────────────────────────────
// Image-generation providers (real official APIs).
// All three are credit/paid-based → blocked entirely in STRICT FREE MODE.
// API shapes are implemented from provider docs and marked "unverified until a
// key is configured" — a failed call reports the true HTTP error, never faked.
// Generated images are used as BACKDROPS only: the real product photo is always
// composited on top unchanged (product accuracy rule).
// ─────────────────────────────────────────────────────────────────────────────

export interface ImageGenOutput {
  image: Buffer;
  note: string;
  watermarkNote: string;
}

export type AspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9';

/** Google Imagen via the Gemini API (:predict). */
export async function googleImagen(prompt: string, aspectRatio: AspectRatio = '1:1'): Promise<ImageGenOutput> {
  const key = (await resolveSecret('GOOGLE_IMAGEN_API_KEY')) ?? (await resolveSecret('GEMINI_API_KEY'));
  if (!key) throw new Error('GOOGLE_IMAGEN_API_KEY / GEMINI_API_KEY not configured');
  const models = ['imagen-4.0-generate-001', 'imagen-3.0-generate-002'];
  let lastErr = '';
  for (const model of models) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:predict?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: { sampleCount: 1, aspectRatio, personGeneration: 'allow_adult' },
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (res.status === 404) {
      lastErr = `model ${model} not available`;
      continue;
    }
    if (!res.ok) throw new Error(`Imagen API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { predictions?: { bytesBase64Encoded?: string; mimeType?: string }[] };
    const b64 = data.predictions?.[0]?.bytesBase64Encoded;
    if (!b64) throw new Error('Imagen returned no image data');
    return {
      image: Buffer.from(b64, 'base64'),
      note: `Google Imagen (${model})`,
      watermarkNote: 'No visible watermark (SynthID metadata may be embedded) — never removed',
    };
  }
  throw new Error(`Imagen: ${lastErr}`);
}

/** Ideogram official API (v3 generate, v2 fallback). */
export async function ideogramImage(prompt: string, aspectRatio: AspectRatio = '1:1'): Promise<ImageGenOutput> {
  const key = await resolveSecret('IDEOGRAM_API_KEY');
  if (!key) throw new Error('IDEOGRAM_API_KEY not configured');
  const sizeMap: Record<AspectRatio, string> = {
    '1:1': 'ASPECT_1_1',
    '3:4': 'ASPECT_3_4',
    '4:3': 'ASPECT_4_3',
    '9:16': 'ASPECT_10_16',
    '16:9': 'ASPECT_16_10',
  };
  const endpoints = ['https://api.ideogram.ai/v1/ideogram-v3/generate', 'https://api.ideogram.ai/v1/ideogram-v2/generate'];
  let lastErr = '';
  for (const endpoint of endpoints) {
    const form = new FormData();
    form.append('prompt', prompt);
    form.append('aspect_ratio', sizeMap[aspectRatio]);
    form.append('rendering_speed', 'DEFAULT');
    form.append('magic_prompt_option', 'AUTO');
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Api-Key': key },
      body: form,
      signal: AbortSignal.timeout(90000),
    });
    if (res.status === 404) {
      lastErr = `endpoint ${endpoint} not available`;
      continue;
    }
    if (!res.ok) throw new Error(`Ideogram API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { data?: { url?: string; is_image_safe?: boolean }[] };
    const url = data.data?.[0]?.url;
    if (!url) throw new Error('Ideogram returned no image URL');
    const imgRes = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!imgRes.ok) throw new Error(`Ideogram image download failed: ${imgRes.status}`);
    return {
      image: Buffer.from(await imgRes.arrayBuffer()),
      note: 'Ideogram (v3/v2 API)',
      watermarkNote: 'API output watermark policy depends on plan — status recorded, never bypassed',
    };
  }
  throw new Error(`Ideogram: ${lastErr}`);
}

/** Adobe Firefly Services (OAuth client_credentials → images/generate). */
export async function adobeFirefly(prompt: string, aspectRatio: AspectRatio = '1:1'): Promise<ImageGenOutput> {
  const clientId = await resolveSecret('FIREFLY_CLIENT_ID');
  const clientSecret = await resolveSecret('FIREFLY_CLIENT_SECRET');
  if (!clientId || !clientSecret) throw new Error('FIREFLY_CLIENT_ID / FIREFLY_CLIENT_SECRET not configured');

  // 1) OAuth token
  const tokenRes = await fetch(
    `https://ims-na1.adobelogin.com/ims/token/v3?grant_type=client_credentials&client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}&scope=firefly_api,ff_apis`,
    { method: 'POST', signal: AbortSignal.timeout(30000) },
  );
  if (!tokenRes.ok) throw new Error(`Firefly OAuth error ${tokenRes.status}: ${(await tokenRes.text()).slice(0, 200)}`);
  const token = ((await tokenRes.json()) as { access_token?: string }).access_token;
  if (!token) throw new Error('Firefly OAuth returned no access token');

  // 2) Generate
  const dims: Record<AspectRatio, { width: number; height: number }> = {
    '1:1': { width: 1024, height: 1024 },
    '3:4': { width: 1024, height: 1365 },
    '4:3': { width: 1365, height: 1024 },
    '9:16': { width: 1024, height: 1820 },
    '16:9': { width: 1820, height: 1024 },
  };
  const res = await fetch('https://firefly.adobe.io/firefly/v1/images/generate', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-api-key': clientId,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt,
      size: dims[aspectRatio],
      contentClass: 'art',
      promptBiasingLocale: 'en-US',
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) throw new Error(`Firefly API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as {
    output?: { images?: { url?: string; uploadHref?: string; id?: string }[] };
  };
  const outImg = data.output?.images?.[0];
  const url = outImg?.url ?? outImg?.uploadHref;
  if (!url) {
    throw new Error(`Firefly: no image URL in response (asset id: ${outImg?.id ?? 'none'}) — fetch /firefly/v1/assets/{id}/content manually if needed`);
  }
  const imgRes = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!imgRes.ok) throw new Error(`Firefly image download failed: ${imgRes.status}`);
  return {
    image: Buffer.from(await imgRes.arrayBuffer()),
    note: 'Adobe Firefly Services',
    watermarkNote: 'No watermark on API output',
  };
}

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
  { id: 'google-imagen', run: googleImagen },
  { id: 'ideogram', run: ideogramImage },
  { id: 'adobe-firefly', run: adobeFirefly },
];

export function imageProviderInfo(id: string): ProviderInfo {
  const info = providerInfo(id);
  if (!info) throw new Error(`Unknown image provider ${id}`);
  return info;
}
