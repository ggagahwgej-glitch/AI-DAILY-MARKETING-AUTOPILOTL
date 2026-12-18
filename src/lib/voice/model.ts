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

// The project's per-file upload limit (tenant-level, ~50MB) blocks any single
// big object on BOTH the plain endpoint (413) and TUS create (413). The one
// deterministic path: split big files into <19MB parts, upload each with the
// plain POST (proven working), and reassemble on download.
const CHUNK_SIZE = 19 * 1024 * 1024;

async function uploadPart(sb: { url: string; key: string; bucket: string }, rel: string, body: Buffer): Promise<{ ok: boolean; err?: string }> {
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

async function headExists(sb: { url: string; key: string; bucket: string }, rel: string): Promise<boolean> {
  try {
    const res = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${KOKORO_STORAGE_PREFIX}/${rel}`, {
      method: 'HEAD',
      headers: { Authorization: `Bearer ${sb.key}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function downloadFromStorage(sb: { url: string; key: string; bucket: string }, rel: string): Promise<Buffer | null> {
  try {
    // whole file first (small files, or legacy single-object big files)
    const res = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${KOKORO_STORAGE_PREFIX}/${rel}`, {
      headers: { Authorization: `Bearer ${sb.key}` },
      cache: 'no-store',
    });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    // chunked parts: <rel>.parts holds the part count, parts are <rel>.part0..N-1
    const sentinel = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${KOKORO_STORAGE_PREFIX}/${rel}.parts`, {
      headers: { Authorization: `Bearer ${sb.key}` },
      cache: 'no-store',
    });
    if (!sentinel.ok) return null;
    const count = Number((await sentinel.text()).trim());
    if (!Number.isInteger(count) || count < 1) return null;
    const chunks: Buffer[] = [];
    for (let i = 0; i < count; i++) {
      const pr = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${KOKORO_STORAGE_PREFIX}/${rel}.part${i}`, {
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
    const body = await fs.readFile(p);
    if (body.length > 40 * 1024 * 1024) {
      // chunked: parts first, sentinel last (a half-mirrored file has no
      // sentinel, so downloads fall back cleanly and the next run re-uploads).
      const count = Math.ceil(body.length / CHUNK_SIZE);
      for (let i = 0; i < count; i++) {
        const partRel = `${rel}.part${i}`;
        if (await headExists(sb, partRel)) {
          report.push({ file: partRel, ok: true, skipped: true });
          continue;
        }
        const chunk = body.subarray(i * CHUNK_SIZE, Math.min((i + 1) * CHUNK_SIZE, body.length));
        const res = await uploadPart(sb, partRel, Buffer.from(chunk));
        report.push({ file: partRel, ok: res.ok, err: res.err });
      }
      if (!(await headExists(sb, `${rel}.parts`))) {
        const res = await uploadPart(sb, `${rel}.parts`, Buffer.from(String(count)));
        report.push({ file: `${rel}.parts`, ok: res.ok, err: res.err });
      } else {
        report.push({ file: `${rel}.parts`, ok: true, skipped: true });
      }
      continue;
    }
    if (await headExists(sb, rel)) {
      report.push({ file: rel, ok: true, skipped: true });
      continue;
    }
    const res = await uploadPart(sb, rel, body);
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

export async function modelDiagnostics(): Promise<{ source: string; tmp: Record<string, number>; mirror: MirrorReport[]; deployment: string }> {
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
  return { source: modelSourceLabel(), tmp, mirror: lastMirrorReport, deployment: process.env.VERCEL_DEPLOYMENT_ID || 'local' };
}
