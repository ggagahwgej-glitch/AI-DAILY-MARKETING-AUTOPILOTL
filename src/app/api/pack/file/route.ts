import fs from 'fs/promises';
import path from 'path';
import { NextRequest } from 'next/server';
import { DATA_DIR, readDataFile } from '@/lib/store';
import { ensureDailyPack, getDailyPack, AUDIO_SIG, VIDEO_SYNC_SIG } from '@/lib/dailyPack';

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

function respond(buf: Buffer, abs: string, kind: string, date: string, productId: string, inline: boolean, probe: boolean) {
  const ext = path.extname(abs).toLowerCase();
  const name = `${kind}-${date}${productId ? `-${productId}` : ''}${ext}`;
  if (probe) {
    return Response.json({ ok: true, kind, date, productId: productId || null, exists: true, bytes: buf.length, contentType: CONTENT_TYPES[ext] ?? 'application/octet-stream' });
  }
  return new Response(new Uint8Array(buf), {
    headers: {
      'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * GET /api/pack/file?kind=video|pdf|poster|voice&productId=<id>[&inline=1]
 *
 * Serve-first, heal-second: if the file exists on THIS instance it streams
 * immediately (poster previews and downloads must never wait on generation).
 * Only a genuinely missing file triggers the piece-wise ensure pipeline —
 * the download button always works instead of 404-ing on a cold instance.
 */
export async function GET(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const kind = params.get('kind') ?? '';
  const productId = params.get('productId') ?? '';
  const inline = params.get('inline') === '1';
  const probe = params.get('probe') === '1';

  const pack = (await getDailyPack()) ?? null;

  // 1) Serve existing file INSTANTLY — no regeneration, no waiting. BUT a
  //    video built under an older audio/sync policy is STALE: never hand the
  //    owner the old cut ("purana video download ho gaya"). Stale videos fall
  //    through to the heal path below (single-flight ensure rebuilds them);
  //    fresh videos still serve instantly. Probes stay read-only/instant.
  const videoStale = Boolean(pack) && kind === 'video' &&
    ((pack?.audioSig ?? '') !== AUDIO_SIG || (pack?.videoSyncSig ?? '') !== VIDEO_SYNC_SIG);
  if (pack && !videoStale) {
    let rel: string | null = null;
    if (kind === 'video') rel = pack.videoRelPath;
    else if (kind === 'pdf') rel = pack.pdfRelPath;
    else if (kind === 'voice') rel = pack.voiceoverRelPath;
    else if (kind === 'poster') rel = pack.items.find((i) => i.productId === productId)?.posterRelPath ?? null;
    if (rel) {
      // Local disk first, then shared storage — any instance can serve any file.
      const buf = await readDataFile(rel);
      if (buf) return respond(buf, rel, kind, pack.date, productId, inline, probe);
    }
  } else if (videoStale && probe) {
    // Report staleness honestly so the UI can show "naya ban raha hai…".
    return Response.json({
      ok: false, kind, exists: false, reason: 'stale-signature',
      packStatus: pack?.status ?? 'none', progress: pack?.progress ?? null, errors: pack?.errors ?? [],
    });
  }

  // 2) File or record missing on this instance. Probes are STRICTLY read-only:
  //    they must report state instantly and never start or join generation.
  if (probe) {
    return Response.json({
      ok: false,
      kind,
      exists: false,
      reason: !pack ? 'pack-not-available' : 'not-generated',
      packStatus: pack?.status ?? 'none',
      progress: pack?.progress ?? null,
      errors: pack?.errors ?? [],
    });
  }

  // Real file requests heal piece-wise, then serve.
  await ensureDailyPack({});
  const healed = (await getDailyPack()) ?? null;
  if (!healed) {
    return probe
      ? Response.json({ ok: false, kind, exists: false, reason: 'pack-not-available' })
      : new Response('Pack not available', { status: 503 });
  }

  let rel: string | null = null;
  if (kind === 'video') rel = healed.videoRelPath;
  else if (kind === 'pdf') rel = healed.pdfRelPath;
  else if (kind === 'voice') rel = healed.voiceoverRelPath;
  else if (kind === 'poster') rel = healed.items.find((i) => i.productId === productId)?.posterRelPath ?? null;
  if (!rel) {
    return probe
      ? Response.json({ ok: false, kind, exists: false, reason: 'not-generated', packStatus: healed.status, errors: healed.errors })
      : new Response(`Not available: ${kind}`, { status: 404 });
  }

  const buf = await readDataFile(rel);
  if (buf) return respond(buf, rel, kind, healed.date, productId, inline, probe);
  return probe
    ? Response.json({ ok: false, kind, exists: false, reason: 'file-missing' })
    : new Response('File missing after regeneration', { status: 404 });
}
