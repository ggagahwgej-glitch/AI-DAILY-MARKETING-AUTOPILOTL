import fs from 'fs/promises';
import path from 'path';
import { readDB, DATA_DIR, hashId } from '@/lib/store';
import { ensurePromotion } from '@/lib/promotion';
import { buildZip, type ZipEntry } from '@/lib/zip';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Bundle all of a promotion's generated assets into one downloadable ZIP.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const promotionId = params.get('promotionId');
  if (!promotionId) return new Response('promotionId required', { status: 400 });
  const resolved = await ensurePromotion({
    promotionId,
    productId: params.get('productId') ?? undefined,
    productName: params.get('productName') ?? undefined,
  });
  if ('error' in resolved) return new Response(resolved.error, { status: 404 });
  const { rec, db, product } = resolved;

  const files: { rel: string; name: string }[] = [
    ...rec.content.posterFiles.map((f) => ({ rel: f, name: `posters/${f.split('/').pop()}` })),
    ...(rec.content.finalVideoFile ? [{ rel: rec.content.finalVideoFile, name: `video/${rec.content.finalVideoFile.split('/').pop()}` }] : []),
    ...(rec.content.voiceoverFile ? [{ rel: rec.content.voiceoverFile, name: `voice/${rec.content.voiceoverFile.split('/').pop()}` }] : []),
    ...(rec.content.videoFile && !rec.content.videoFile.startsWith('http')
      ? [{ rel: rec.content.videoFile, name: `video/raw-${rec.content.videoFile.split('/').pop()}` }]
      : []),
  ];

  const captions = db.captions[rec.id] ?? [];
  const blueprint = db.blueprints[rec.id] ?? null;

  const entries: ZipEntry[] = [];
  for (const f of files) {
    const abs = path.resolve(DATA_DIR, f.rel);
    if (!abs.startsWith(path.resolve(DATA_DIR))) continue;
    try {
      entries.push({ name: f.name, data: await fs.readFile(abs) });
    } catch {
      /* skip missing */
    }
  }

  const manifest = {
    campaign: rec.selectionDate,
    product: product
      ? { name: product.name, url: product.url, price: product.price, note: 'All product data taken verbatim from the connected website.' }
      : null,
    reason: rec.reason,
    captions,
    videoBlueprint: blueprint,
    ctaUrl: db.website.ctaUrl || db.website.url,
    generatedAt: new Date().toISOString(),
  };
  entries.push({ name: 'campaign-manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8') });

  const captionsTxt = captions.map((c) => `=== ${c.style.toUpperCase()} ===\n${c.caption}\n`).join('\n');
  if (captionsTxt) entries.push({ name: 'captions.txt', data: Buffer.from(captionsTxt, 'utf-8') });

  if (blueprint) {
    const bpTxt =
      `VIDEO BLUEPRINT (${blueprint.style}, ${blueprint.totalDurationSec}s, ${blueprint.resolution})\n\n` +
      blueprint.scenes
        .map(
          (s) =>
            `SCENE ${s.id} — ${s.durationSec}s\n` +
            `Visual: ${s.visualDescription}\nCamera: ${s.cameraAngle} (${s.cameraMovement})\n` +
            `Lighting: ${s.lighting}\nBackground: ${s.background}\n` +
            `Image prompt: ${s.imagePrompt}\nVideo prompt: ${s.videoPrompt}\n` +
            `Text overlay: ${s.textOverlay}\nTransition: ${s.transition}\n`,
        )
        .join('\n') +
      `\nVOICEOVER SCRIPT:\n${blueprint.voiceoverScript}\n`;
    entries.push({ name: 'video-blueprint.txt', data: Buffer.from(bpTxt, 'utf-8') });
  }

  const zip = buildZip(entries);
  const zipName = `campaign-${rec.selectionDate}-${hashId(rec.id)}.zip`;
  return new Response(new Uint8Array(zip), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${zipName}"`,
    },
  });
}
