/**
 * MIA Local Core — model weights manager.
 *
 * The owner asked us to keep the engine's model files in OUR OWN Supabase
 * storage ("supabase me dal do taki gum na hi… load jada pade"): nothing can
 * disappear behind a third-party host, and cold starts pull from our own
 * storage instead of HuggingFace. With generous storage ("bindas storage")
 * the full open model set lives here permanently.
 *
 * Resolution order for the Kokoro model directory:
 *   1. /tmp/mia-kokoro cache (warm invocations — instant).
 *   2. OUR Supabase storage (models/kokoro/) — the durable source of truth.
 *   3. HuggingFace (first-ever run only) — then mirrored up to our storage
 *      in the background so it is never needed again.
 */

import fs from 'fs/promises';
import path from 'path';
import os from 'os';

export const KOKORO_STORAGE_PREFIX = 'models/kokoro';

/** Files that make up the local model dir for transformers.js. */
const MODEL_FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'special_tokens_map.json',
  'generation_config.json',
  'preprocessor_config.json',
  'onnx/model_quantized.onnx',
] as const;

const HF_BASE = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main';

function supabaseBase(): { url: string; key: string; bucket: string } | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_BUCKET || 'autopilot';
  return url && key ? { url: url.replace(/\/$/, ''), key, bucket } : null;
}

function localDir(): string {
  return process.env.MIA_MODEL_DIR || path.join(os.tmpdir(), 'mia-kokoro');
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function uploadToStorage(sb: { url: string; key: string; bucket: string }, rel: string, body: Buffer): Promise<boolean> {
  try {
    const res = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${KOKORO_STORAGE_PREFIX}/${rel}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sb.key}`,
        'Content-Type': 'application/octet-stream',
        'x-upsert': 'true',
      },
      body: new Uint8Array(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function downloadFromStorage(sb: { url: string; key: string; bucket: string }, rel: string): Promise<Buffer | null> {
  try {
    const res = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${KOKORO_STORAGE_PREFIX}/${rel}`, {
      headers: { Authorization: `Bearer ${sb.key}` },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

async function downloadFromHf(rel: string): Promise<Buffer | null> {
  try {
    const res = await fetch(`${HF_BASE}/${rel}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

async function modelComplete(dir: string): Promise<boolean> {
  return (
    (await exists(path.join(dir, 'config.json'))) &&
    (await exists(path.join(dir, 'onnx', 'model_quantized.onnx')))
  );
}

/** Mirror whatever is in the local model dir up to our storage (idempotent).
 *  Skips files already present so only the first-ever run pays the upload. */
async function mirrorToStorage(sb: { url: string; key: string; bucket: string }, dir: string): Promise<void> {
  for (const rel of MODEL_FILES) {
    const p = path.join(dir, rel);
    if (!(await exists(p))) continue;
    try {
      const head = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${KOKORO_STORAGE_PREFIX}/${rel}`, {
        method: 'HEAD',
        headers: { Authorization: `Bearer ${sb.key}` },
      });
      if (head.ok) continue; // already durable
    } catch {
      /* fall through to upload */
    }
    const body = await fs.readFile(p);
    await uploadToStorage(sb, rel, body);
  }
}

/**
 * Ensure the Kokoro model is present locally and return the directory for
 * `from_pretrained`. Never throws for optional files — a minimal run needs
 * config.json + onnx/model_quantized.onnx (+ tokenizer.json for text).
 */
export async function ensureKokoroModel(): Promise<string> {
  const dir = localDir();
  if (await modelComplete(dir)) return dir;

  await fs.mkdir(path.join(dir, 'onnx'), { recursive: true });
  const sb = supabaseBase();
  let gotCore = false;

  for (const rel of MODEL_FILES) {
    const p = path.join(dir, rel);
    if (await exists(p)) {
      gotCore = gotCore || rel === 'onnx/model_quantized.onnx';
      continue;
    }
    // 2) OUR storage first — 3) HuggingFace as the first-run bootstrap.
    const body = (sb ? await downloadFromStorage(sb, rel) : null) ?? (await downloadFromHf(rel));
    if (!body) continue;
    await fs.writeFile(p, body);
    if (rel === 'onnx/model_quantized.onnx') gotCore = true;
  }

  if (!(await modelComplete(dir))) {
    throw new Error('kokoro model unavailable (core files missing)');
  }

  // Durable mirror: everything ends up in OUR storage for the next cold start.
  // Blocking on purpose — serverless background work freezes with the
  // response and the upload would be cut mid-file. After the first complete
  // mirror the HEAD-skip makes this a no-op.
  if (sb) {
    await mirrorToStorage(sb, dir).catch(() => undefined);
  }
  return dir;
}

/** Dashboard/diagnostics: where the weights currently come from. */
export function modelSourceLabel(): string {
  return supabaseBase() ? 'Supabase storage (ours) + cache' : 'HuggingFace bootstrap';
}
