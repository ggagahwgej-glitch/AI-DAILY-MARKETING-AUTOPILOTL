/**
 * MIA DESI — Piper hi_IN-priyamvada, a GENUINELY NATIVE Indian Hindi female
 * voice, running INSIDE the app (ONNX, zero external voice APIs).
 *
 * WHY (Task-43, owner: "Hindi kam nepali jada lag raha hai"): Kokoro's Hindi
 * voices (hf_alpha/hf_beta) are officially C-grade — trained on only ~MM
 * minutes of data — and their Hindi carries a Nepali-tinted accent (the
 * owner caught it by ear; the community says the same: "Hindi 3/10, flat").
 * Piper's priyamvada is trained on a real native Hindi female speaker —
 * SHUDDH DESI Hindi by construction.
 *
 * Pipeline: Hinglish → OUR Devanagari (hinglishG2p) → eSpeak 'hi' IPA →
 * piper phoneme ids (from the model's own config) → VITS inference via
 * onnxruntime-node → 22.05 kHz PCM → resampled to 24 kHz for the shared
 * studio chain. Non-autoregressive VITS = naturally stutter-free.
 *
 * Model weights: /tmp cache → OUR Supabase storage (models/piper/) →
 * HuggingFace bootstrap (first-ever run only), same policy as Kokoro.
 */

import fs from 'fs/promises';
import path from 'path';
import os from 'os';

export const PIPER_VOICES: Record<string, { hfPath: string; nativeSR: number; label: string }> = {
  priyamvada: {
    hfPath: 'hi/hi_IN/priyamvada/medium/hi_IN-priyamvada-medium',
    nativeSR: 22050,
    label: 'MIA DESI — Priyamvada (native Indian Hindi female)',
  },
};

interface PiperConfig {
  audio: { sample_rate: number };
  phoneme_id_map: Record<string, number[]>;
  inference: { noise_scale: number; length_scale: number; noise_w: number };
  num_speakers?: number;
}

const STORAGE_PREFIX = 'models/piper';
const CHUNK_SIZE = 19 * 1024 * 1024;

function supabaseBase(): { url: string; key: string; bucket: string } | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_BUCKET || 'autopilot';
  return url && key ? { url: url.replace(/\/$/, ''), key, bucket } : null;
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function sbDownload(sb: { url: string; key: string; bucket: string }, rel: string): Promise<Buffer | null> {
  try {
    const res = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${STORAGE_PREFIX}/${rel}`, {
      headers: { Authorization: `Bearer ${sb.key}` },
      cache: 'no-store',
    });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    const sentinel = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${STORAGE_PREFIX}/${rel}.parts`, {
      headers: { Authorization: `Bearer ${sb.key}` },
      cache: 'no-store',
    });
    if (!sentinel.ok) return null;
    const count = Number((await sentinel.text()).trim());
    if (!Number.isInteger(count) || count < 1) return null;
    const chunks: Buffer[] = [];
    for (let i = 0; i < count; i++) {
      const pr = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${STORAGE_PREFIX}/${rel}.part${i}`, {
        headers: { Authorization: `Bearer ${sb.key}` },
        cache: 'no-store',
      });
      if (!pr.ok) return null;
      chunks.push(Buffer.from(await pr.arrayBuffer()));
    }
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

async function sbUpload(sb: { url: string; key: string; bucket: string }, rel: string, body: Buffer): Promise<boolean> {
  try {
    const res = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${STORAGE_PREFIX}/${rel}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sb.key}`, 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' },
      body: new Uint8Array(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function sbHead(sb: { url: string; key: string; bucket: string }, rel: string): Promise<boolean> {
  try {
    const res = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${STORAGE_PREFIX}/${rel}`, {
      method: 'HEAD',
      headers: { Authorization: `Bearer ${sb.key}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Mirror one local file into our storage (chunked when big). Idempotent. */
async function mirrorFile(sb: { url: string; key: string; bucket: string }, rel: string): Promise<void> {
  const abs = path.join(piperDir(), rel);
  if (!(await exists(abs))) return;
  const body = await fs.readFile(abs);
  if (body.length > 19 * 1024 * 1024) {
    const count = Math.ceil(body.length / CHUNK_SIZE);
    for (let i = 0; i < count; i++) {
      const partRel = `${rel}.part${i}`;
      if (await sbHead(sb, partRel)) continue;
      await sbUpload(sb, partRel, Buffer.from(body.subarray(i * CHUNK_SIZE, Math.min((i + 1) * CHUNK_SIZE, body.length))));
    }
    if (!(await sbHead(sb, `${rel}.parts`))) await sbUpload(sb, `${rel}.parts`, Buffer.from(String(count)));
    return;
  }
  if (await sbHead(sb, rel)) return;
  await sbUpload(sb, rel, body);
}

function piperDir(): string {
  return process.env.MIA_MODEL_DIR ? path.join(process.env.MIA_MODEL_DIR, 'piper') : path.join(os.tmpdir(), 'mia-piper');
}

async function hfDownload(hfPath: string): Promise<Buffer | null> {
  try {
    const res = await fetch(`https://huggingface.co/rhasspy/piper-voices/resolve/main/${hfPath}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

let ensurePromise: Promise<{ dir: string; config: PiperConfig; modelPath: string }> | null = null;

/**
 * Ensure the priyamvada model + config are on local disk. OUR Supabase first,
 * HuggingFace only as the first-ever bootstrap; everything is mirrored up to
 * our storage in the same call (blocking — serverless work freezes after the
 * response, exactly like the Kokoro mirror).
 */
export async function ensurePiperModel(voiceName = 'priyamvada'): Promise<{ dir: string; config: PiperConfig; modelPath: string }> {
  const spec = PIPER_VOICES[voiceName];
  if (!spec) throw new Error(`unknown piper voice ${voiceName}`);
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const dir = piperDir();
      await fs.mkdir(dir, { recursive: true });
      const sb = supabaseBase();
      const base = path.basename(spec.hfPath); // hi_IN-priyamvada-medium
      const files: { rel: string; hf: string }[] = [
        { rel: `${base}.onnx.json`, hf: `${spec.hfPath}.onnx.json` },
        { rel: `${base}.onnx`, hf: `${spec.hfPath}.onnx` },
      ];
      for (const f of files) {
        const p = path.join(dir, f.rel);
        if (await exists(p)) continue;
        const body = (sb ? await sbDownload(sb, f.rel) : null) ?? (await hfDownload(f.hf));
        if (!body || body.length < 100) throw new Error(`piper model file unavailable: ${f.rel}`);
        await fs.writeFile(p, body);
      }
      if (sb) {
        for (const f of files) await mirrorFile(sb, f.rel).catch(() => undefined);
      }
      const config = JSON.parse(await fs.readFile(path.join(dir, `${base}.onnx.json`), 'utf-8')) as PiperConfig;
      if (!config.phoneme_id_map || !config.audio?.sample_rate) throw new Error('piper config malformed');
      return { dir, config, modelPath: path.join(dir, `${base}.onnx`) };
    })().catch((err) => {
      ensurePromise = null; // allow retry after a transient failure
      throw err;
    });
  }
  return ensurePromise;
}

// ── ONNX session (loaded once per instance) ──────────────────────────────────
let sessionPromise: Promise<unknown> | null = null;
let sessionNames: { input: string; lengths: string; scales: string; sid: string | null } | null = null;

async function getSession(modelPath: string): Promise<unknown> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = (await import('onnxruntime-node')) as unknown as {
        InferenceSession: { create: (p: string, o?: Record<string, unknown>) => Promise<{ inputNames: string[] }> };
      };
      const session = await ort.InferenceSession.create(modelPath, {
        executionProviders: ['cpu'],
        graphOptimizationLevel: 'all',
      });
      const names = session.inputNames ?? [];
      sessionNames = {
        input: names.find((n) => n === 'input') ?? names[0] ?? 'input',
        lengths: names.find((n) => n === 'input_lengths') ?? 'input_lengths',
        scales: names.find((n) => n === 'scales') ?? 'scales',
        sid: names.find((n) => n === 'sid') ?? null,
      };
      return session;
    })().catch((err) => {
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

// ── eSpeak 'hi' IPA → piper phoneme ids ──────────────────────────────────────
// Standard piper VITS input: [BOS, (id, PAD)*, EOS] where the map values are
// LISTS and PAD is inserted after every phoneme.
export function ipaToPiperIds(ipa: string, map: Record<string, number[]>): { ids: bigint[]; missRate: number } {
  const bos = map['^'] ?? [1];
  const eos = map['$'] ?? [2];
  const pad = map['_'] ?? [0];
  const ids: number[] = [...bos];
  let total = 0;
  let missed = 0;
  for (const ch of Array.from(ipa)) {
    if (ch === '_' || ch === '\n' || ch === '\r') continue;
    total++;
    const m = map[ch];
    if (m) {
      ids.push(...m);
      ids.push(...pad);
    } else {
      // piper was trained on espeak IPA — a stray symbol is skipped, but if
      // TOO many are missing the mapping is wrong and we must NOT produce
      // garbage audio (the caller falls back to Kokoro).
      missed++;
    }
  }
  ids.push(...eos);
  return { ids: ids.map((n) => BigInt(n)), missRate: total ? missed / total : 1 };
}

/** Linear resample float32 PCM (mono). */
function resampleLinear(input: Float32Array, fromSR: number, toSR: number): Float32Array {
  if (fromSR === toSR) return input;
  const ratio = fromSR / toSR;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

/**
 * Synthesize DEVANAGARI text with the native priyamvada voice → 24 kHz mono
 * s16le PCM. `speed` > 1 = faster. Throws on failure; the caller must not
 * silently substitute Kokoro's owner-rejected accent in a published video.
 */
export async function synthesizePiperPcm(devanagariText: string, speed = 1.0, voiceName = 'priyamvada'): Promise<{ pcm: Buffer; sampleRate: number }> {
  const { config, modelPath } = await ensurePiperModel(voiceName);
  const spec = PIPER_VOICES[voiceName];
  const { espeakHiIpa } = await import('./hinglishG2p');
  const ipa = await espeakHiIpa(devanagariText);
  if (!ipa || ipa.length < 1) throw new Error('piper: empty IPA');

  const { ids, missRate } = ipaToPiperIds(ipa, config.phoneme_id_map);
  if (missRate > 0.15) throw new Error(`piper: phoneme mapping miss rate ${(missRate * 100).toFixed(0)}% — refusing garbage`);
  if (ids.length < 3) throw new Error('piper: no phoneme ids');

  const session = (await getSession(modelPath)) as {
    run: (feeds: Record<string, unknown>) => Promise<Record<string, { data: Float32Array | bigint[]; dims: number[] }>>;
  };
  const ort = (await import('onnxruntime-node')) as unknown as {
    Tensor: new (type: string, data: unknown, dims: number[]) => unknown;
  };
  const feeds: Record<string, unknown> = {};
  const inputName = sessionNames?.input ?? 'input';
  feeds[inputName] = new ort.Tensor('int64', BigInt64Array.from(ids), [1, ids.length]);
  feeds[sessionNames?.lengths ?? 'input_lengths'] = new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]);
  const noise = config.inference?.noise_scale ?? 0.667;
  const noiseW = config.inference?.noise_w ?? 0.8;
  const lengthScale = (config.inference?.length_scale ?? 1) / Math.max(0.5, Math.min(2, speed));
  feeds[sessionNames?.scales ?? 'scales'] = new ort.Tensor('float32', Float32Array.from([noise, lengthScale, noiseW]), [3]);
  if (sessionNames?.sid) feeds[sessionNames.sid] = new ort.Tensor('int64', BigInt64Array.from([BigInt(0)]), [1]);

  const t0 = Date.now();
  const out = await session.run(feeds);
  const outKey = Object.keys(out)[0];
  const audio = out[outKey]?.data as Float32Array;
  if (!audio || audio.length < 1200) throw new Error('piper: empty audio');

  const nativeSR = config.audio?.sample_rate || spec.nativeSR;
  const resampled = resampleLinear(audio, nativeSR, 24000);
  const pcm = Buffer.alloc(resampled.length * 2);
  let sumSq = 0;
  for (let i = 0; i < resampled.length; i++) {
    const s = Math.max(-1, Math.min(1, resampled[i]));
    sumSq += s * s;
    pcm.writeInt16LE(s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), i * 2);
  }
  const rms = Math.sqrt(sumSq / Math.max(1, resampled.length));
  if (rms < 0.003) throw new Error('piper: near-silent audio');
  console.log(`[piper] ${voiceName}: ${ids.length} ids -> ${(resampled.length / 24000).toFixed(2)}s in ${Date.now() - t0}ms (miss ${(missRate * 100).toFixed(1)}%)`);
  return { pcm, sampleRate: 24000 };
}
