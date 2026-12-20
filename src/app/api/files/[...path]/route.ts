import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { DATA_DIR } from '@/lib/store';

export const dynamic = 'force-dynamic';

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
  '.zip': 'application/zip',
};

// Serve generated artifacts (posters, videos, audio, exports) from the data dir.
// Files stream from disk (never buffered whole into memory) with HTTP Range
// support so video preview/scrubbing stays responsive.
export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await ctx.params;
  const rel = parts.join('/');
  // Path traversal guard
  const abs = path.resolve(DATA_DIR, rel);
  if (!abs.startsWith(path.resolve(DATA_DIR))) {
    return new Response('Forbidden', { status: 403 });
  }
  // Sensitive-file guard — never serve secrets or app data, even if a file
  // with that name exists on disk or in shared storage. Artifacts are media
  // and text only; JSON/data/secret material must never leave the server.
  const base = path.basename(rel).toLowerCase();
  const fext = path.extname(rel).toLowerCase();
  const forbidden =
    base.startsWith('.') ||
    base === 'secrets.json' ||
    base === 'db.json' ||
    base.includes('secret') ||
    base.includes('credential') ||
    base.includes('token') ||
    base === '.env' ||
    base.startsWith('.env') ||
    fext === '.json' ||
    fext === '.env';
  if (forbidden) {
    return new Response('Forbidden', { status: 403 });
  }
  let stat;
  try {
    stat = await fsp.stat(abs);
    if (!stat.isFile()) return new Response('Not found', { status: 404 });
  } catch {
    // Local disk miss — serverless lambdas don't share a filesystem, so fall
    // back to shared storage (readDataFile also caches the file locally).
    const { readDataFile } = await import('@/lib/store');
    const buf = await readDataFile(rel);
    if (!buf) return new Response('Not found', { status: 404 });
    const ext = path.extname(abs).toLowerCase();
    const headers = new Headers({
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Length': String(buf.length),
    });
    const download = new URL(req.url).searchParams.get('download');
    if (download) {
      headers.set('Content-Disposition', `attachment; filename="${path.basename(abs)}"`);
    }
    const range = req.headers.get('range');
    const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : buf.length - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= buf.length) {
        headers.set('Content-Range', `bytes */${buf.length}`);
        return new Response(null, { status: 416, headers });
      }
      end = Math.min(end, buf.length - 1);
      headers.set('Content-Range', `bytes ${start}-${end}/${buf.length}`);
      headers.set('Content-Length', String(end - start + 1));
      return new Response(new Uint8Array(buf.subarray(start, end + 1)), { status: 206, headers });
    }
    return new Response(new Uint8Array(buf), { status: 200, headers });
  }

  const ext = path.extname(abs).toLowerCase();
  const headers = new Headers({
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  });
  const download = new URL(req.url).searchParams.get('download');
  if (download) {
    headers.set('Content-Disposition', `attachment; filename="${path.basename(abs)}"`);
  }

  // Range request (video scrubbing)
  const range = req.headers.get('range');
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
        headers.set('Content-Range', `bytes */${stat.size}`);
        return new Response(null, { status: 416, headers });
      }
      end = Math.min(end, stat.size - 1);
      headers.set('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      headers.set('Content-Length', String(end - start + 1));
      const stream = fs.createReadStream(abs, { start, end });
      return new Response(Readable.toWeb(stream) as ReadableStream, { status: 206, headers });
    }
  }

  headers.set('Content-Length', String(stat.size));
  const stream = fs.createReadStream(abs);
  return new Response(Readable.toWeb(stream) as ReadableStream, { status: 200, headers });
}
