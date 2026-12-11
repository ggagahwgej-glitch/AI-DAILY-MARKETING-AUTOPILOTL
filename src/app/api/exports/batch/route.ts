import fs from 'fs/promises';
import path from 'path';
import { readDB, DATA_DIR, hashId } from '@/lib/store';
import { buildZip, type ZipEntry } from '@/lib/zip';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * GET /api/exports/batch?ids=a,b,c — the MONTHLY CONTENT PACK:
 * one ZIP containing one folder per day (posters + video + voice + captions +
 * blueprint + manifest). Download once, post daily from the folders.
 */
export async function GET(req: Request) {
  const idsParam = new URL(req.url).searchParams.get('ids');
  if (!idsParam) return new Response('ids required (comma-separated promotion ids)', { status: 400 });
  const ids = idsParam.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 31);
  const db = await readDB();

  const entries: ZipEntry[] = [];
  const packManifest: { date: string; product: string; folder: string; hasVideo: boolean }[] = [];

  for (const id of ids) {
    const rec = db.promotions.find((p) => p.id === id);
    if (!rec) continue;
    const product = db.products.find((p) => p.id === rec.productId);
    const folder = `${rec.selectionDate}-${(product?.name ?? 'product').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}`;

    const files: { rel: string; name: string }[] = [
      ...rec.content.posterFiles.map((f) => ({ rel: f, name: `${folder}/posters/${f.split('/').pop()}` })),
      ...(rec.content.finalVideoFile ? [{ rel: rec.content.finalVideoFile, name: `${folder}/video/${rec.content.finalVideoFile.split('/').pop()}` }] : []),
      ...(rec.content.voiceoverFile ? [{ rel: rec.content.voiceoverFile, name: `${folder}/voice/${rec.content.voiceoverFile.split('/').pop()}` }] : []),
    ];
    for (const f of files) {
      const abs = path.resolve(DATA_DIR, f.rel);
      if (!abs.startsWith(path.resolve(DATA_DIR))) continue;
      try {
        entries.push({ name: f.name, data: await fs.readFile(abs) });
      } catch {
        /* skip missing */
      }
    }

    const captions = db.captions[rec.id] ?? [];
    const captionsTxt = captions.map((c) => `=== ${c.style.toUpperCase()} ===\n${c.caption}\n`).join('\n');
    if (captionsTxt) entries.push({ name: `${folder}/captions.txt`, data: Buffer.from(captionsTxt, 'utf-8') });

    const blueprint = db.blueprints[rec.id] ?? null;
    if (blueprint) {
      const bpTxt =
        `VIDEO BLUEPRINT (${blueprint.style}, ${blueprint.totalDurationSec}s)\n\n` +
        blueprint.scenes.map((s) => `SCENE ${s.id} — ${s.durationSec}s\n${s.visualDescription}\nOverlay: ${s.textOverlay}\n`).join('\n') +
        `\nVOICEOVER SCRIPT:\n${blueprint.voiceoverScript}\n`;
      entries.push({ name: `${folder}/video-blueprint.txt`, data: Buffer.from(bpTxt, 'utf-8') });
    }

    packManifest.push({
      date: rec.selectionDate,
      product: product?.name ?? rec.productName,
      folder,
      hasVideo: !!rec.content.finalVideoFile,
    });
  }

  if (entries.length === 0) return new Response('No generated assets found for the given ids', { status: 404 });

  const ctaUrl = db.website.ctaUrl || db.website.url;
  entries.push({
    name: 'MONTH-PACK-MANIFEST.json',
    data: Buffer.from(
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          ctaUrl,
          days: packManifest,
          note: 'One folder per day — post daily from each folder. All product data taken verbatim from the connected website. Nothing was auto-published.',
        },
        null,
        2,
      ),
      'utf-8',
    ),
  });

  const zip = buildZip(entries);
  return new Response(new Uint8Array(zip), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="month-pack-${hashId(idsParam)}.zip"`,
    },
  });
}
