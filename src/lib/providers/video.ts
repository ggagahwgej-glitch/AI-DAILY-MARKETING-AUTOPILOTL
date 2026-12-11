import type { Product, VideoBlueprint, VideoSettings } from '../types';
import { resolveSecret } from '../store';
import { providerInfo } from './registry';
import type { ProviderInfo } from '../types';

// ─────────────────────────────────────────────────────────────────────────────
// Video generation providers. Each returns a video URL or throws so the
// Provider Manager can fall through the chain. We never fake success.
// ─────────────────────────────────────────────────────────────────────────────

export interface VideoGenOutput {
  videoUrl?: string;
  note: string;
}

function promptFor(blueprint: VideoBlueprint, product: Product): string {
  return [
    `Create a ${blueprint.totalDurationSec}-second vertical 9:16 promotional video for the product "${product.name}".`,
    `CRITICAL: the product must look EXACTLY like the reference product image supplied by the user. Do not redesign, recolor or morph it.`,
    ...blueprint.scenes.map(
      (s) => `Scene ${s.id} (${s.durationSec}s): ${s.videoPrompt} Text overlay: "${s.textOverlay}". Transition: ${s.transition}.`,
    ),
  ].join('\n');
}

export const googleVeo: { info: ProviderInfo; run: (b: VideoBlueprint, p: Product, s: VideoSettings) => Promise<VideoGenOutput> } = {
  info: providerInfo('google-veo')!,
  run: async (blueprint, product) => {
    const key = (await resolveSecret('GOOGLE_VEO_API_KEY')) ?? (await resolveSecret('GEMINI_API_KEY'));
    if (!key) throw new Error('GOOGLE_VEO_API_KEY / GEMINI_API_KEY not configured');
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/veo-2.0-generate-001:predictLongRunning`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        instances: [{ prompt: promptFor(blueprint, product) }],
        parameters: { aspectRatio: '9:16', durationSeconds: String(blueprint.totalDurationSec), personGeneration: 'allow_adult' },
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`Veo API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { name?: string };
    if (!data.name) throw new Error('Veo: no operation name returned');
    // Poll the long-running operation (bounded)
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const poll = await fetch(`https://generativelanguage.googleapis.com/v1beta/${data.name}`, {
        headers: { 'x-goog-api-key': key },
        signal: AbortSignal.timeout(20000),
      });
      if (!poll.ok) continue;
      const done = (await poll.json()) as {
        done?: boolean;
        response?: { generateVideoResponse?: { generatedSamples?: { video?: { uri?: string } }[] } };
        error?: { message?: string };
      };
      if (done.error) throw new Error(`Veo: ${done.error.message ?? 'generation failed'}`);
      const uri = done.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
      if (done.done && uri) return { videoUrl: `${uri}&key=${key}`, note: 'Generated with Google Veo' };
      if (done.done) throw new Error('Veo finished but returned no video');
    }
    throw new Error('Veo generation timed out after 150s');
  },
};

export const pixverse: { info: ProviderInfo; run: (b: VideoBlueprint, p: Product, s: VideoSettings) => Promise<VideoGenOutput> } = {
  info: providerInfo('pixverse')!,
  run: async (blueprint, product) => {
    const key = await resolveSecret('PIXVERSE_API_KEY');
    if (!key) throw new Error('PIXVERSE_API_KEY not configured');
    const res = await fetch('https://api.pixverse.ai/openapi/v1/video/generate', {
      method: 'POST',
      headers: { 'API-KEY': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: promptFor(blueprint, product),
        aspect_ratio: '9:16',
        duration: blueprint.totalDurationSec >= 20 ? 10 : 5,
        motion_mode: 'smooth',
        negative_prompt: 'redesigned product, changed colors, distorted product, text artifacts',
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw new Error(`PixVerse API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { Resp?: { result?: string }; code?: number; msg?: string };
    const taskId = data.Resp?.result ?? (data as unknown as { result?: string }).result;
    if (!taskId) throw new Error(`PixVerse: no task id (${data.msg ?? 'unknown response'})`);
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const poll = await fetch(`https://api.pixverse.ai/openapi/v1/video/result/${taskId}`, {
        headers: { 'API-KEY': key },
        signal: AbortSignal.timeout(20000),
      });
      if (!poll.ok) continue;
      const status = (await poll.json()) as { Resp?: { status?: number; url?: string } };
      const s = status.Resp;
      if (s?.status === 1 && s.url) return { videoUrl: s.url, note: 'Generated with PixVerse' };
      if (s?.status === 7 || s?.status === 8) throw new Error('PixVerse generation failed');
    }
    throw new Error('PixVerse generation timed out');
  },
};

export const kling: { info: ProviderInfo; run: (b: VideoBlueprint, p: Product, s: VideoSettings) => Promise<VideoGenOutput> } = {
  info: providerInfo('kling')!,
  run: async (blueprint, product) => {
    const access = await resolveSecret('KLING_ACCESS_KEY');
    const secret = await resolveSecret('KLING_SECRET_KEY');
    if (!access || !secret) throw new Error('KLING_ACCESS_KEY / KLING_SECRET_KEY not configured');
    // Kling requires a JWT signed with HS256 using the secret key
    const { createHmac } = await import('crypto');
    const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');
    const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const now = Math.floor(Date.now() / 1000);
    const payload = b64url(JSON.stringify({ iss: access, exp: now + 1800, nbf: now - 5 }));
    const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
    const jwt = `${header}.${payload}.${sig}`;

    const res = await fetch('https://api-beijing.klingai.com/v1/videos/text2video', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({
        prompt: promptFor(blueprint, product).slice(0, 2500),
        aspect_ratio: '9:16',
        duration: String(Math.min(10, blueprint.totalDurationSec)),
        mode: 'std',
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw new Error(`Kling API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { code?: number; message?: string; data?: { task_id?: string } };
    const taskId = data.data?.task_id;
    if (!taskId) throw new Error(`Kling: no task id (${data.message ?? 'unknown'})`);
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 6000));
      const poll = await fetch(`https://api-beijing.klingai.com/v1/videos/text2video/${taskId}`, {
        headers: { Authorization: `Bearer ${jwt}` },
        signal: AbortSignal.timeout(20000),
      });
      if (!poll.ok) continue;
      const st = (await poll.json()) as { data?: { task_status?: string; task_result?: { videos?: { url?: string }[] } } };
      if (st.data?.task_status === 'succeed') {
        const url = st.data.task_result?.videos?.[0]?.url;
        if (url) return { videoUrl: url, note: 'Generated with Kling AI' };
        throw new Error('Kling succeeded but returned no video URL');
      }
      if (st.data?.task_status === 'failed') throw new Error('Kling generation failed');
    }
    throw new Error('Kling generation timed out');
  },
};

export const vidu: { info: ProviderInfo; run: (b: VideoBlueprint, p: Product, s: VideoSettings) => Promise<VideoGenOutput> } = {
  info: providerInfo('vidu')!,
  run: async (blueprint, product) => {
    const key = await resolveSecret('VIDU_API_KEY');
    if (!key) throw new Error('VIDU_API_KEY not configured');
    const res = await fetch('https://api.vidu.studio/ent/biz/v1/videos/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key },
      body: JSON.stringify({
        model: 'vidu-v1',
        prompt: promptFor(blueprint, product).slice(0, 2500),
        aspect_ratio: '9:16',
        duration: Math.min(8, blueprint.totalDurationSec),
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw new Error(`Vidu API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { id?: string; error?: { message?: string } };
    if (data.error) throw new Error(`Vidu: ${data.error.message}`);
    if (!data.id) throw new Error('Vidu: no generation id');
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const poll = await fetch(`https://api.vidu.studio/ent/biz/v1/videos/generations/${data.id}`, {
        headers: { 'x-api-key': key },
        signal: AbortSignal.timeout(20000),
      });
      if (!poll.ok) continue;
      const st = (await poll.json()) as { state?: string; outputs?: string[] };
      if (st.state === 'success' && st.outputs?.[0]) return { videoUrl: st.outputs[0], note: 'Generated with Vidu' };
      if (st.state === 'failed') throw new Error('Vidu generation failed');
    }
    throw new Error('Vidu generation timed out');
  },
};

/** Runway dev API (image_to_video / text_to_video with task polling). */
export const runway: { info: ProviderInfo; run: (b: VideoBlueprint, p: Product, s: VideoSettings) => Promise<VideoGenOutput> } = {
  info: providerInfo('runway')!,
  run: async (blueprint, product) => {
    const key = await resolveSecret('RUNWAY_API_KEY');
    if (!key) throw new Error('RUNWAY_API_KEY not configured');
    const headers: Record<string, string> = {
      Authorization: `Bearer ${key}`,
      'X-Runway-Version': '2024-11-06',
      'Content-Type': 'application/json',
    };
    const duration = Math.min(10, Math.max(5, blueprint.totalDurationSec));

    // Prefer image_to_video with the REAL product photo as the first frame
    let body: Record<string, unknown> = {
      model: 'gen3a_turbo',
      promptText: promptFor(blueprint, product).slice(0, 500),
      ratio: '768:1280',
      duration,
    };
    if (product.images[0]) {
      try {
        const { fetchBinary } = await import('../scanner/fetcher');
        const img = await fetchBinary(product.images[0]);
        if (img?.buf?.length) {
          const mime = img.contentType || 'image/jpeg';
          body = {
            ...body,
            promptImage: `data:${mime};base64,${img.buf.toString('base64')}`,
          };
        }
      } catch {
        /* fall back to text_to_video */
      }
    }

    const res = await fetch('https://api.dev.runwayml.com/v1/text_to_video', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw new Error(`Runway API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { id?: string };
    if (!data.id) throw new Error('Runway: no task id');
    for (let i = 0; i < 36; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const poll = await fetch(`https://api.dev.runwayml.com/v1/tasks/${data.id}`, { headers, signal: AbortSignal.timeout(20000) });
      if (!poll.ok) continue;
      const st = (await poll.json()) as { status?: string; output?: string[]; failure?: string };
      if (st.status === 'SUCCEEDED' && st.output?.[0]) return { videoUrl: st.output[0], note: 'Generated with Runway' };
      if (st.status === 'FAILED') throw new Error(`Runway generation failed${st.failure ? `: ${st.failure}` : ''}`);
    }
    throw new Error('Runway generation timed out');
  },
};
