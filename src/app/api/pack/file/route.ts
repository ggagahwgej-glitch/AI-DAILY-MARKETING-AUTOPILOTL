import fs from 'fs/promises';
import path from 'path';
import { NextRequest } from 'next/server';
import { DATA_DIR } from '@/lib/store';
import { ensureDailyPack, getDailyPack } from '@/lib/dailyPack';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
};

/**
 * GET /api/pack/file?kind=video|pdf|poster|voice&productId=<id>
 *
 * Self-healing download: serverless instances each have their own ephemeral
 * storage, so a generated file can be missing on the instance that serves the
 * download tap. This route regenerates what's missing (usually just a cache
 * hit on a warm instance) and then streams the file — the download button
 * ALWAYS works instead of 404-ing on a cold instance.
 */
export async function GET(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const kind = params.get('kind') ?? '';
  const productId = params.get('productId') ?? '';

  // Heal / complete today's pack on this instance first.
  await ensureDailyPack({});
  const pack = (await getDailyPack()) ?? null;
  if (!pack) return new Response('Pack not available', { status: 503 });

  let rel: string | null = null;
  if (kind === 'video') rel = pack.videoRelPath;
  else if (kind === 'pdf') rel = pack.pdfRelPath;
  else if (kind === 'voice') rel = pack.voiceoverRelPath;
  else if (kind === 'poster') rel = pack.items.find((i) => i.productId === productId)?.posterRelPath ?? null;
  if (!rel) return new Response(`Not available: ${kind}`, { status: 404 });

  const abs = path.join(DATA_DIR, rel);
  try {
    const buf = await fs.readFile(abs);
    const ext = path.extname(abs).toLowerCase();
    const name = `${kind}-${pack.date}${productId ? `-${productId}` : ''}${ext}`;
    const inline = params.get('inline') === '1';
    return new Response(new Uint8Array(buf), {
      headers: {
        'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return new Response('File missing after regeneration', { status: 404 });
  }
}
