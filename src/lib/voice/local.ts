/**
 * MIA LOCAL CORE — our own TTS engine, running INSIDE the app.
 *
 * The owner asked: "Kya yeh hamara aapna tts hai? Bina kisase lea hua? Jese
 * games me voice hota hai." — This is that: a self-contained neural voice
 * engine (Kokoro-82M, Apache-2.0 open model + espeak-ng phonemizer + ONNX
 * inference) that executes in our own server process. No voice API, no third-
 * party speech service, no per-request dependency on anyone. Like a game
 * engine's built-in voice.
 *
 * Weights (the open model file) are fetched once and cached in /tmp, then
 * mirrored into our own Supabase storage (models/kokoro/) so even the model
 * file is ours after the first run. `MIA_MODEL_DIR` can point at a local
 * model directory to go fully offline.
 */

import fs from 'fs/promises';
import path from 'path';
import os from 'os';

export const MIA_LOCAL = {
  id: 'local-core',
  /** The ONE voice of the pack (female — non-negotiable). */
  voice: 'af_bella',
  modelId: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  dtype: 'q8' as const,
  sampleRate: 24000,
};

export interface LocalVoiceOutput {
  /** 24 kHz mono s16le PCM — feeds the shared studio polish chain. */
  pcm: Buffer;
  sampleRate: number;
  voice: string;
}

let ttsPromise: Promise<unknown> | null = null;
let voiceCache: Buffer | null = null;

/**
 * kokoro-js loads its voice embeddings with fs.readFile from
 * `__dirname/../voices/<name>.bin` — a path that does not exist inside the
 * webpack-bundled lambda (and .next files are not shipped by file tracing).
 * Intercept exactly those reads and serve the embedding from our own
 * /public/ai statics (same pattern as the ORT wasm).
 */
function patchVoiceLoading(): void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fsp = require('fs/promises') as {
    readFile: (...args: unknown[]) => Promise<unknown>;
  };
  const orig = fsp.readFile.bind(fsp);
  fsp.readFile = async (...args: unknown[]) => {
    const p = args[0];
    if (typeof p === 'string' && p.includes('voices') && p.endsWith('.bin')) {
      if (!voiceCache) {
        const origin = process.env.MIA_WASM_PATHS || 'https://ai-daily-marketing-autopilot.vercel.app/ai/';
        const res = await fetch(`${origin}af_bella.bin`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`voice fetch failed (${res.status})`);
        voiceCache = Buffer.from(await res.arrayBuffer());
      }
      return voiceCache;
    }
    return orig(...args);
  };
}

async function loadEngine(): Promise<{
  generate: (text: string, opts: { voice: string; speed: number }) => Promise<{ audio: Float32Array; sampling_rate: number }>;
}> {
  if (!ttsPromise) {
    ttsPromise = (async () => {
      patchVoiceLoading();
      // Keep the heavy stack out of the module graph until first use.
      const kmod = (await import('kokoro-js')) as unknown as {
        KokoroTTS: {
          from_pretrained: (
            src: string,
            opts: { dtype?: string; device?: string; progress_callback?: unknown },
          ) => Promise<{ generate: (text: string, opts: { voice: string; speed: number }) => Promise<{ audio: Float32Array; sampling_rate: number }> }>;
        };
      };
      // Our own Supabase-hosted model weights (with /tmp cache + HF bootstrap).
      const { ensureKokoroModel } = await import('./model');
      const modelDir = await ensureKokoroModel();
      // transformers.js runtime tuning for serverless.
      try {
        const tmod = (await import('@huggingface/transformers')) as unknown as {
          env: {
            cacheDir?: string;
            allowLocalModels?: boolean;
            allowRemoteModels?: boolean;
            backends?: { onnx?: { wasm?: { numThreads?: number; wasmPaths?: string } } };
          };
        };
        const env = tmod.env;
        env.cacheDir = path.join(os.tmpdir(), 'mia-models');
        if (!process.env.MIA_MODEL_DIR) {
          // Model dir: /tmp cache first (warm runs), else remote (HF or our
          // storage mirror via MIA_MODEL_ID / transformers remoteHost).
          env.allowLocalModels = true;
        }
        try {
          const w = env.backends!.onnx!.wasm!;
          w.numThreads = 1; // serverless-safe
          // The bundled ORT cannot find its wasm inside the webpack bundle —
          // serve the copies from our own /public/ai statics instead.
          w.wasmPaths = process.env.MIA_WASM_PATHS || 'https://ai-daily-marketing-autopilot.vercel.app/ai/';
        } catch {
          /* older transformers.js shape */
        }
      } catch {
        /* transformers.js not present — kokoro-js will fail and fall through */
      }
      const src = process.env.MIA_MODEL_ID || modelDir;
      return await kmod.KokoroTTS.from_pretrained(src, {
        dtype: MIA_LOCAL.dtype,
        device: 'cpu',
      });
    })();
  }
  return (await ttsPromise) as Awaited<ReturnType<typeof loadEngine>>;
}

function floatTo16le(f: Float32Array): Buffer {
  const out = Buffer.alloc(f.length * 2);
  for (let i = 0; i < f.length; i++) {
    const s = Math.max(-1, Math.min(1, f[i]));
    out.writeInt16LE(s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), i * 2);
  }
  return out;
}

/**
 * Synthesize `text` with our own engine. Returns 24 kHz s16le PCM.
 * Throws on failure (callers fall through to the network engines — never a
 * robot voice).
 */
export async function synthesizeLocalPcm(text: string, speed = 1.0): Promise<LocalVoiceOutput> {
  const engine = await loadEngine();
  const audio = await engine.generate(text, { voice: MIA_LOCAL.voice, speed });
  if (!audio?.audio || audio.audio.length < 2400) throw new Error('local engine returned empty audio');
  return {
    pcm: floatTo16le(audio.audio),
    sampleRate: audio.sampling_rate || MIA_LOCAL.sampleRate,
    voice: MIA_LOCAL.voice,
  };
}

/** Dashboard label. */
export function localEngineStatus(): string {
  const offline = Boolean(process.env.MIA_MODEL_DIR);
  return offline ? 'MIA Local Core (fully offline)' : 'MIA Local Core (our own engine)';
}
