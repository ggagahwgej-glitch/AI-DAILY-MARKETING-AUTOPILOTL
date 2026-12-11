import fs from 'fs/promises';
import path from 'path';
import PDFDocument from 'pdfkit';
import {
  readDB,
  updateDB,
  log,
  todayStr,
  hashId,
  emptyContent,
  DATA_DIR,
  AUDIO_DIR,
  EXPORT_DIR,
} from './store';
import type {
  DailyPack,
  Database,
  PackItem,
  Product,
  PromotionRecord,
  VideoBlueprint,
  VideoScene,
} from './types';
import { scoreProduct } from './selection/agent';
import { generateCaptions } from './captions/generator';
import { renderPoster } from './posters/renderer';
import { assembleVideo, cachedImagePath } from './video/assemble';
import { executeWithFallback } from './providers/manager';
import { streamElements, ttsmaker, type VoiceOutput } from './providers/voice';

// ─────────────────────────────────────────────────────────────────────────────
// THE DAILY PACK — zero-touch content production.
//
// Every day the AI itself picks 5 products (rotating, never repeating inside
// the no-repeat window), writes captions for each, renders 5 posters,
// assembles ONE combined vertical video featuring all 5 products with a
// voiceover, and packs the captions + hashtags into a PDF. The owner only
// downloads. Runs on the daily cron (before 7 AM) and self-heals on page
// load if serverless storage lost the files.
// ─────────────────────────────────────────────────────────────────────────────

export const PACK_SIZE = 5;
const PACK_PDF_FONTS = [
  path.join(process.cwd(), 'src/lib/fonts/DejaVuSans.ttf'),
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
];

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function absOf(rel: string): string {
  return path.join(DATA_DIR, rel);
}

// ── 1. Selection: 5 products, scored + category-diverse, no repeats ──────────

function pickFiveProducts(db: Database, date: string): Product[] {
  const seed = parseInt(hashId(`pack:${date}`).slice(0, 8), 16) % 100000;
  const scored = db.products
    .map((p) => ({ p, s: scoreProduct(p, db.products, db.promotions, db.website, db.settings.noRepeatDays, seed) }))
    .filter((x) => Boolean(x.s.eligible))
    .sort((a, b) => b.s.total - a.s.total);

  const picks: { p: Product; s: unknown }[] = [];
  const catCount = new Map<string, number>();
  while (picks.length < PACK_SIZE && picks.length < scored.length) {
    let bestIdx = -1;
    let bestAdj = -Infinity;
    for (let i = 0; i < scored.length; i++) {
      if (picks.some((x) => x.p.id === scored[i].p.id)) continue;
      const cat = scored[i].p.category ?? 'Other';
      const adj = scored[i].s.total - (catCount.get(cat) ?? 0) * 25; // spread categories
      if (adj > bestAdj) {
        bestAdj = adj;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    picks.push(scored[bestIdx]);
    const cat = scored[bestIdx].p.category ?? 'Other';
    catCount.set(cat, (catCount.get(cat) ?? 0) + 1);
  }
  return picks.map((x) => x.p);
}

// ── 2. Combined video blueprint: intro + 5 product scenes + CTA outro ────────

function shortName(name: string, max = 52): string {
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

function priceText(p: Product): string {
  return p.price ? `${p.price.value}${p.price.currency ? ` ${p.price.currency}` : ''}` : '';
}

function buildPackBlueprint(products: Product[], siteName: string): VideoBlueprint {
  const scenes: VideoScene[] = [];
  let id = 0;
  const mk = (durationSec: number, overlay: string, visual: string): VideoScene => ({
    id: id++,
    durationSec,
    visualDescription: visual,
    cameraAngle: 'eye-level',
    cameraMovement: 'slow push-in',
    lighting: 'soft studio light',
    background: 'deep gradient',
    imagePrompt: visual,
    videoPrompt: visual,
    textOverlay: overlay,
    transition: 'fade',
  });

  scenes.push(mk(5, `Today's 5 Finds · ${shortName(siteName, 28)}`, 'Branded intro card for the daily picks'));
  for (const p of products) {
    const price = priceText(p);
    scenes.push(
      mk(10, `${shortName(p.name)}${price ? ` · ${price}` : ''}`, `Real product photo showcase: ${p.name}`),
    );
  }
  scenes.push(mk(6, `${shortName(siteName, 28)} · Shop now`, 'Closing call-to-action card'));

  const price = (p: Product) => (priceText(p) ? ` at ${priceText(p)}` : '');
  const voiceoverScript =
    `Today's top five finds from ${siteName}. ` +
    products.map((p) => `${shortName(p.name, 42)}${price(p)}`).join('. ') +
    `. Visit ${siteName} and grab yours. Links are below.`;

  return {
    id: hashId(`pack-bp:${products.map((p) => p.id).join(',')}`),
    productId: products[0]?.id ?? 'pack',
    style: 'reel',
    totalDurationSec: scenes.reduce((a, s) => a + s.durationSec, 0),
    aspect: '9:16',
    resolution: '1080x1920',
    voiceoverScript: voiceoverScript.slice(0, 900),
    scenes,
    createdAt: new Date().toISOString(),
  };
}

// ── 3. PDF: captions + hashtags sheet ───────────────────────────────────────

async function buildPackPdf(
  items: PackItem[],
  db: Database,
  outPath: string,
): Promise<void> {
  const doc = new PDFDocument({ size: 'A4', margin: 46, bufferPages: true });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const finished = new Promise<void>((resolve, reject) => {
    doc.on('end', resolve);
    doc.on('error', reject);
  });

  // Unicode font (₹, accents) when available; Helvetica fallback is ASCII-safe.
  let unicode = false;
  for (const cand of PACK_PDF_FONTS) {
    try {
      await fs.access(cand);
      doc.registerFont('body', cand);
      doc.font('body');
      unicode = true;
      break;
    } catch {
      /* try next */
    }
  }
  const safe = (t: string) => (unicode ? t : t.replace(/[^\x20-\x7E\n]/g, ''));

  const siteName = db.website.name || 'Our store';
  doc.fontSize(19).fillColor('#111').text(safe(`Daily Content Pack — ${db.website.name || ''}`.trim()));
  doc.moveDown(0.2);
  doc.fontSize(10).fillColor('#555').text(
    safe(`${todayStr()} · 5 products · captions + hashtags · post them and drive everything to ${db.website.ctaUrl || db.website.url}`),
  );
  doc.moveDown(0.8);

  items.forEach((item, idx) => {
    if (idx > 0) doc.addPage();
    const product = db.products.find((p) => p.id === item.productId);
    doc.fontSize(15).fillColor('#111').text(safe(`${idx + 1}. ${item.productName}`));
    const meta = [
      product?.brand,
      product?.category,
      product ? priceText(product) : '',
      product?.availability,
    ]
      .filter(Boolean)
      .join('  ·  ');
    if (meta) {
      doc.moveDown(0.2);
      doc.fontSize(9).fillColor('#666').text(safe(meta));
    }
    doc.moveDown(0.5);

    item.captionVariants.forEach((v, vi) => {
      doc.fontSize(11).fillColor('#222').text(safe(`Caption ${vi + 1} — ${v.style}`));
      doc.moveDown(0.15);
      doc.fontSize(10).fillColor('#000').text(safe(v.caption), { lineGap: 2 });
      if (v.cta) {
        doc.moveDown(0.15);
        doc.fontSize(9).fillColor('#444').text(safe(`CTA: ${v.cta}`));
      }
      if (v.hashtags?.length) {
        doc.moveDown(0.1);
        doc.fontSize(9).fillColor('#7a3ff2').text(safe(v.hashtags.join(' ')));
      }
      doc.moveDown(0.6);
    });

    doc.moveDown(0.2);
    doc.fontSize(9).fillColor('#0a5').text(safe(`Buy link: ${item.productUrl}`));
    if (db.website.ctaUrl) {
      doc.moveDown(0.1);
      doc.fontSize(9).fillColor('#0a5').text(safe(`All roads lead to: ${db.website.ctaUrl}`));
    }
    void siteName;
  });

  doc.moveDown(1);
  doc.fontSize(8).fillColor('#999').text(
    safe(`Generated automatically by AI Daily Marketing Autopilot. Every product detail comes verbatim from ${db.website.url} — nothing is invented. You post manually; nothing is ever auto-published.`),
  );

  doc.end();
  await finished;
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, Buffer.concat(chunks));
}

// ── 4. Piece-wise pack generation (resumable) ───────────────────────────────

async function persistPack(mutate: (pack: DailyPack, db: Database) => void, date: string): Promise<void> {
  await updateDB((db) => {
    let pack = db.packs.find((p) => p.date === date);
    if (!pack) {
      pack = {
        date,
        status: 'generating',
        productIds: [],
        items: [],
        videoRelPath: null,
        voiceoverRelPath: null,
        pdfRelPath: null,
        videoDurationSec: null,
        createdAt: new Date().toISOString(),
        readyAt: null,
        errors: [],
      };
      db.packs.unshift(pack);
    }
    mutate(pack, db);
    return undefined;
  });
}

async function generatePack(date: string, force: boolean): Promise<DailyPack> {
  const db0 = await readDB();
  let pack = db0.packs.find((p) => p.date === date);

  // Step 1 — selection
  let products: Product[];
  if (!force && pack && pack.productIds.length > 0) {
    products = pack.productIds
      .map((id) => db0.products.find((p) => p.id === id))
      .filter((p): p is Product => Boolean(p));
  } else {
    products = pickFiveProducts(db0, date);
    if (products.length === 0) {
      await persistPack((p) => {
        p.status = 'failed';
        p.errors = ['No eligible products (all inside the no-repeat window or catalogue empty).'];
      }, date);
      throw new Error('No eligible products for today’s pack.');
    }
    await persistPack((p) => {
      p.status = 'generating';
      p.productIds = products.map((x) => x.id);
      p.items = products.map((x) => ({
        productId: x.id,
        productName: x.name,
        productUrl: x.url,
        posterRelPath: null,
        captionVariants: [],
      }));
      p.errors = [];
    }, date);
    await log('pack', `Daily pack ${date}: AI picked ${products.length} products — ${products.map((p) => p.name).join(' | ')}`, 'success');
  }

  // Step 2 — posters (1 per product, IG Feed) + captions
  const items: PackItem[] = [];
  for (const product of products) {
    let item: PackItem | undefined;
    await persistPack((p) => {
      item = p.items.find((x) => x.productId === product.id);
      if (!item) {
        item = {
          productId: product.id,
          productName: product.name,
          productUrl: product.url,
          posterRelPath: null,
          captionVariants: [],
        };
        p.items.push(item);
      }
    }, date);
    const it = item!;

    // poster
    if (force || !it.posterRelPath || !(await fileExists(absOf(it.posterRelPath)))) {
      try {
        const rendered = await renderPoster(product, db0.website, {
          styleId: db0.settings.defaultPosterStyle,
          formatId: 'ig-feed',
          outDir: `pack-${date}-${product.id}`,
        });
        it.posterRelPath = rendered.relPath;
        await persistPack((p) => {
          const cur = p.items.find((x) => x.productId === product.id);
          if (cur) cur.posterRelPath = rendered.relPath;
        }, date);
      } catch (err) {
        await persistPack((p) => {
          p.errors.push(`Poster failed for ${product.name}: ${(err as Error).message}`);
        }, date);
      }
    }

    // captions
    if (force || it.captionVariants.length === 0) {
      try {
        const cap = await generateCaptions(product, db0.website, db0.settings.captionTone);
        it.captionVariants = cap.variants;
        await persistPack((p) => {
          const cur = p.items.find((x) => x.productId === product.id);
          if (cur) cur.captionVariants = cap.variants;
        }, date);
      } catch (err) {
        await persistPack((p) => {
          p.errors.push(`Captions failed for ${product.name}: ${(err as Error).message}`);
        }, date);
      }
    }
    items.push(it);
  }

  // Step 3 — voiceover (free TTS; continues without voice if unavailable)
  let voiceRel: string | null = pack?.voiceoverRelPath ?? null;
  if (force || !voiceRel || !(await fileExists(absOf(voiceRel)))) {
    voiceRel = null;
    const blueprint0 = buildPackBlueprint(products, db0.website.name || 'our store');
    const settings = { ...db0.settings.voice };
    try {
      const result = await executeWithFallback<VoiceOutput & { provider: string }>('voice', [
        { info: streamElements.info, run: async () => ({ ...(await streamElements.run(blueprint0.voiceoverScript, settings)), provider: 'StreamElements TTS' }) },
        { info: ttsmaker.info, run: async () => ({ ...(await ttsmaker.run(blueprint0.voiceoverScript, settings)), provider: 'TTSMaker' }) },
      ]);
      if (result.ok && result.value) {
        const fileName = `pack-${date}-${hashId(date).slice(0, 6)}.${result.value.ext || 'mp3'}`;
        await fs.mkdir(AUDIO_DIR, { recursive: true });
        await fs.writeFile(path.join(AUDIO_DIR, fileName), result.value.audio);
        voiceRel = path.join('audio', fileName);
        await log('pack', `Pack voiceover generated via ${result.value.provider}`, 'success');
      }
    } catch (err) {
      await persistPack((p) => {
        p.errors.push(`Voiceover unavailable: ${(err as Error).message} (video will be silent)`);
      }, date);
    }
    await persistPack((p) => {
      p.voiceoverRelPath = voiceRel;
    }, date);
  }

  // Step 4 — ONE combined video (all 5 products)
  let videoRel: string | null = pack?.videoRelPath ?? null;
  let videoDur: number | null = pack?.videoDurationSec ?? null;
  if (force || !videoRel || !(await fileExists(absOf(videoRel)))) {
    const blueprint = buildPackBlueprint(products, db0.website.name || 'our store');
    const sceneOverrides = await Promise.all(
      blueprint.scenes.map(async (sc, i) => {
        if (i === 0 || i === blueprint.scenes.length - 1) return null; // intro/outro use base product images
        const prod = products[i - 1];
        const img = prod ? await cachedImagePath(prod, 0) : null;
        return img ? { imageAbsPath: img } : null;
      }),
    );
    const res = await assembleVideo(products[0], blueprint, db0.website, {
      outDir: `pack-${date}`,
      voiceoverRelPath: voiceRel,
      musicRelPath: db0.settings.video.musicFile,
      subtitles: db0.settings.video.subtitles,
      sourceMode: 'product',
      sceneOverrides,
    });
    videoRel = res.relPath;
    videoDur = res.durationSec;
    await persistPack((p) => {
      p.videoRelPath = videoRel;
      p.videoDurationSec = videoDur;
    }, date);
    await log('pack', `Combined pack video assembled: ${res.relPath} (${res.durationSec}s)`, 'success');
  }

  // Step 5 — captions + hashtags PDF
  let pdfRel: string | null = pack?.pdfRelPath ?? null;
  if (force || !pdfRel || !(await fileExists(absOf(pdfRel)))) {
    pdfRel = path.join('exports', `pack-${date}-captions.pdf`);
    const dbNow = await readDB();
    const itemsNow = dbNow.packs.find((p) => p.date === date)?.items ?? items;
    await buildPackPdf(itemsNow, dbNow, absOf(pdfRel));
    await persistPack((p) => {
      p.pdfRelPath = pdfRel;
    }, date);
    await log('pack', `Captions PDF generated: ${pdfRel}`, 'success');
  }

  // Step 6 — promotion records (drives the no-repeat memory + old pages)
  await updateDB((db) => {
    for (const product of products) {
      const id = `pack-${date}-${product.id}`;
      const existing = db.promotions.find((r) => r.id === id);
      const item = items.find((x) => x.productId === product.id);
      if (existing) {
        existing.content.posterGenerated = Boolean(item?.posterRelPath);
        existing.content.posterFiles = item?.posterRelPath ? [item.posterRelPath] : [];
        existing.content.captionsGenerated = Boolean(item?.captionVariants.length);
        existing.content.finalVideoAssembled = Boolean(videoRel);
        existing.content.finalVideoFile = videoRel;
        existing.content.voiceoverGenerated = Boolean(voiceRel);
        existing.content.voiceoverFile = voiceRel;
        if (existing.status === 'suggested') existing.status = 'generated';
      } else {
        const rec: PromotionRecord = {
          id,
          productId: product.id,
          productName: product.name,
          productUrl: product.url,
          selectionDate: date,
          promotionDate: date,
          reason: 'Auto-selected by the daily 5-pack (fully automatic).',
          status: 'generated',
          seed: 0,
          content: {
            ...emptyContent(),
            posterGenerated: Boolean(item?.posterRelPath),
            posterFiles: item?.posterRelPath ? [item.posterRelPath] : [],
            captionsGenerated: Boolean(item?.captionVariants.length),
            finalVideoAssembled: Boolean(videoRel),
            finalVideoFile: videoRel,
            voiceoverGenerated: Boolean(voiceRel),
            voiceoverFile: voiceRel,
          },
          publishedAt: null,
          publishedPlatforms: [],
          performance: { impressions: null, clicks: null, visits: null, notes: '' },
        };
        db.promotions.unshift(rec);
      }
    }
    return undefined;
  });

  // Final state
  let final: DailyPack | null = null;
  await persistPack((p) => {
    p.status = 'ready';
    p.readyAt = new Date().toISOString();
    final = p;
  }, date);
  await log('pack', `Daily pack ${date} READY: ${products.length} posters + captions + ${videoDur ?? '?'}s video + PDF`, 'success');
  return final!;
}

// Single-flight: cron + page load must never generate twice concurrently.
let packInFlight: { date: string; promise: Promise<DailyPack> } | null = null;

/** Get today's pack without generating. */
export async function getDailyPack(date = todayStr()): Promise<DailyPack | null> {
  const db = await readDB();
  return db.packs.find((p) => p.date === date) ?? null;
}

/**
 * Make today's pack exist and be complete — generating whatever pieces are
 * missing. Idempotent; safe to call from the cron AND from page loads.
 */
export async function ensureDailyPack(opts: { force?: boolean; date?: string } = {}): Promise<DailyPack> {
  const date = opts.date ?? todayStr();
  if (packInFlight && packInFlight.date === date && !opts.force) return packInFlight.promise;

  const run = (async () => {
    const existing = await getDailyPack(date);
    if (existing && existing.status === 'ready' && !opts.force) {
      const postersOk = await Promise.all(
        existing.items.map(async (i) => !i.posterRelPath || (await fileExists(absOf(i.posterRelPath)))),
      );
      const filesOk =
        postersOk.every(Boolean) &&
        (!existing.videoRelPath || (await fileExists(absOf(existing.videoRelPath)))) &&
        (!existing.pdfRelPath || (await fileExists(absOf(existing.pdfRelPath))));
      // Even if a file vanished, piece-wise generation restores only what's missing.
      if (filesOk && existing.productIds.length > 0) return existing;
    }
    return generatePack(date, Boolean(opts.force));
  })();

  packInFlight = { date, promise: run };
  try {
    return await run;
  } finally {
    if (packInFlight?.promise === run) packInFlight = null;
  }
}

/** Absolute paths of a pack's downloadable files (for ZIP bundling). */
export function packFileEntries(pack: DailyPack): { rel: string; name: string }[] {
  const out: { rel: string; name: string }[] = [];
  if (pack.videoRelPath) out.push({ rel: pack.videoRelPath, name: `video/${pack.videoRelPath.split('/').pop()}` });
  for (const item of pack.items) {
    if (item.posterRelPath) {
      // Name by product so 5 posters never collide in the ZIP.
      const n = item.productId.replace(/[^a-z0-9-]/gi, '') || 'poster';
      out.push({ rel: item.posterRelPath, name: `posters/${n}-poster.png` });
    }
  }
  if (pack.voiceoverRelPath) out.push({ rel: pack.voiceoverRelPath, name: `voice/${pack.voiceoverRelPath.split('/').pop()}` });
  if (pack.pdfRelPath) out.push({ rel: pack.pdfRelPath, name: `pdf/${pack.pdfRelPath.split('/').pop()}` });
  return out;
}
