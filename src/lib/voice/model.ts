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

async function uploadToStorage(sb: { url: string; key: string; bucket: string }, rel: string, body: Buffer): Promise<{ ok: boolean; err?: string }> {
  // The plain object endpoint hard-caps uploads (413 EntityTooLarge around ~50MB
  // at the gateway regardless of bucket file_size_limit) — big files use TUS.
  if (body.length > 40 * 1024 * 1024) return uploadResumable(sb, rel, body);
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
    return res.ok ? { ok: true } : { ok: false, err: `POST ${res.status}: ${(await res.text()).slice(0, 300)}` };
  } catch (e) {
    return { ok: false, err: `POST throw: ${String(e)}` };
  }
}

/** TUS resumable upload — kept as a fallback path for very big files. */
function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64');
}

export async function uploadResumable(sb: { url: string; key: string; bucket: string }, rel: string, body: Buffer): Promise<{ ok: boolean; err?: string }> {
  try {
    const objectPath = `${KOKORO_STORAGE_PREFIX}/${rel}`;
    // Per supabase/storage tus namingFunction: metadata keys are
    // `bucketName` + `objectName` + `contentType`, values standard base64.
    const meta = [`bucketName ${b64(sb.bucket)}`, `objectName ${b64(objectPath)}`, `contentType ${b64('application/octet-stream')}`].join(',');
    const create = await fetch(`${sb.url}/storage/v1/upload/resumable`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sb.key}`,
        'x-upsert': 'true',
        'Tus-Resumable': '1.0.0',
        'Upload-Length': String(body.length),
        'Upload-Metadata': meta,
      },
    });
    if (!create.ok) return { ok: false, err: `TUS create ${create.status}: ${(await create.text()).slice(0, 300)}` };
    let uploadUrl = create.headers.get('location') || '';
    if (!uploadUrl) {
      try {
        const j = (await create.json()) as { upload_url?: string };
        uploadUrl = j.upload_url || '';
      } catch {
        /* no body */
      }
    }
    if (!uploadUrl) return { ok: false, err: 'TUS create: no Location/upload_url' };
    if (uploadUrl.startsWith('/')) uploadUrl = `${sb.url}${uploadUrl}`;
    const CHUNK = 6 * 1024 * 1024;
    let offset = 0;
    while (offset < body.length) {
      const chunk = body.subarray(offset, offset + CHUNK);
      const patch = await fetch(uploadUrl, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${sb.key}`,
          'Tus-Resumable': '1.0.0',
          'Upload-Offset': String(offset),
          'Content-Type': 'application/offset+octet-stream',
        },
        body: new Uint8Array(chunk),
      });
      if (!patch.ok) return { ok: false, err: `TUS patch@${offset} ${patch.status}: ${(await patch.text()).slice(0, 300)}` };
      offset += chunk.length;
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, err: `TUS throw: ${String(e)}` };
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
export type MirrorReport = { file: string; ok: boolean; skipped?: boolean; err?: string };
let lastMirrorReport: MirrorReport[] = [];

async function mirrorToStorage(sb: { url: string; key: string; bucket: string }, dir: string): Promise<void> {
  const report: MirrorReport[] = [];
  lastMirrorReport = report;
  for (const rel of MODEL_FILES) {
    const p = path.join(dir, rel);
    if (!(await exists(p))) {
      report.push({ file: rel, ok: false, skipped: true, err: 'not local' });
      continue;
    }
    try {
      const head = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${KOKORO_STORAGE_PREFIX}/${rel}`, {
        method: 'HEAD',
        headers: { Authorization: `Bearer ${sb.key}` },
      });
      if (head.ok) {
        report.push({ file: rel, ok: true, skipped: true });
        continue; // already durable
      }
    } catch {
      /* fall through to upload */
    }
    const body = await fs.readFile(p);
    const res = await uploadToStorage(sb, rel, body);
    report.push({ file: rel, ok: res.ok, err: res.err });
  }
}

/**
 * Ensure the Kokoro model is present locally and return the directory for
 * `from_pretrained`. Never throws for optional files — a minimal run needs
 * config.json + onnx/model_quantized.onnx (+ tokenizer.json for text).
 */
export async function ensureKokoroModel(): Promise<string> {
  const dir = localDir();
  const sb = supabaseBase();

  if (!(await modelComplete(dir))) {
    await fs.mkdir(path.join(dir, 'onnx'), { recursive: true });
    for (const rel of MODEL_FILES) {
      const p = path.join(dir, rel);
      if (await exists(p)) continue;
      // 2) OUR storage first — 3) HuggingFace as the first-run bootstrap.
      const body = (sb ? await downloadFromStorage(sb, rel) : null) ?? (await downloadFromHf(rel));
      if (!body) continue;
      await fs.writeFile(p, body);
    }
    if (!(await modelComplete(dir))) {
      throw new Error('kokoro model unavailable (core files missing)');
    }
  }

  // Durable mirror: everything ends up in OUR storage. Runs on EVERY call
  // (warm cache hits included — that early-return skip was the bug that left
  // the big weights un-mirrored), but the HEAD-skip makes repeat calls cheap.
  // Blocking on purpose — serverless background work freezes with the
  // response and the upload would be cut mid-file.
  if (sb) {
    await mirrorToStorage(sb, dir).catch(() => undefined);
  }
  return dir;
}

/** Dashboard/diagnostics: where the weights currently come from + last mirror run. */
export function modelSourceLabel(): string {
  return supabaseBase() ? 'Supabase storage (ours) + cache' : 'HuggingFace bootstrap';
}

export async function modelDiagnostics(): Promise<{ source: string; tmp: Record<string, number>; mirror: MirrorReport[] }> {
  const dir = await ensureKokoroModel();
  const tmp: Record<string, number> = {};
  for (const f of MODEL_FILES) {
    try {
      const st = await fs.stat(path.join(dir, f));
      tmp[f] = st.size;
    } catch {
      tmp[f] = -1;
    }
  }
  return { source: modelSourceLabel(), tmp, mirror: lastMirrorReport };
}
