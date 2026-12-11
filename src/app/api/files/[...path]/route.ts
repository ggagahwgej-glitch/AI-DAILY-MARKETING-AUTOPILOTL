import fs from 'fs/promises';
import path from 'path';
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
export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await ctx.params;
  const rel = parts.join('/');
  // Path traversal guard
  const abs = path.resolve(DATA_DIR, rel);
  if (!abs.startsWith(path.resolve(DATA_DIR))) {
    return new Response('Forbidden', { status: 403 });
  }
  try {
    const buf = await fs.readFile(abs);
    const ext = path.extname(abs).toLowerCase();
    const headers = new Headers({
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    const download = new URL(req.url).searchParams.get('download');
    if (download) {
      const name = path.basename(abs);
      headers.set('Content-Disposition', `attachment; filename="${name}"`);
    }
    return new Response(new Uint8Array(buf), { headers });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
