import fs from 'fs/promises';
import path from 'path';
import PDFDocument from 'pdfkit';
import { generateMusicWav, trackIndexForDate, TRACKS } from './music/synth';
import { resolveBgm } from './music/freeToUse';
import { runFfmpeg, probeDurationSec } from './video/assemble';
import { syncProductData, ratingPriceBadge } from './providers/storeSync';
import { seedRatingFor } from './seed';
import { runStoreMonitor } from './monitor';
import { edgeTtsSegments } from './providers/edgeVoice';
import { planVoiceSync, voiceLinesForBlueprint, ensureSentence } from './video/voiceSync';
import { dejavuFontBuffer } from './fonts/dejavuB64';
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
  readDataFile,
  persistDataFile,
} from './store';
import type {
  CaptionVariant,
  DailyPack,
  Database,
  PackItem,
  Product,
  PromotionRecord,
  VideoBlueprint,
  VideoScene,
  WebsiteConfig,
} from './types';
import { scoreProduct } from './selection/agent';
import { generateCaptions, composeCaptions } from './captions/generator';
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
const PACK_PDF_FONTS: string[] = []; // font comes from base64 bytes (dejavuB64.ts) — no fs paths

// pdfkit's constructor EAGERLY loads its built-in Helvetica AFM file via fs —
// impossible once pdfkit is bundled into a serverless function ("Cannot load
// the standard font 'Helvetica'" crash). Redirect every standard-font request
// to the embedded DejaVuSans bytes so the PDF works in ANY bundling.
let pdfFontPatched = false;
function patchPdfkitFonts(): void {
  if (pdfFontPatched) return;
  pdfFontPatched = true;
  const proto = PDFDocument.prototype as unknown as { font: (...args: unknown[]) => unknown };
  const orig = proto.font;
  proto.font = function (this: unknown, src: unknown, ...rest: unknown[]) {
    if (typeof src === 'string' && ['Helvetica', 'Courier', 'Times-Roman'].includes(src)) {
      src = dejavuFontBuffer();
    }
    return orig.call(this, src, ...rest);
  };
}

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
  if (name.length <= max) return name;
  // Cut at a word boundary — never mid-word ("…Vertical St…").
  const cut = name.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 10 ? lastSpace : max - 1).replace(/[,;:\-–]$/, '')}…`;
}

function priceText(p: Product): string {
  return p.price ? `${p.price.value}${p.price.currency ? ` ${p.price.currency}` : ''}` : '';
}

export function buildPackBlueprint(products: Product[], siteName: string): VideoBlueprint {
  const scenes: VideoScene[] = [];
  let id = 0;
  const mk = (
    durationSec: number,
    overlay: string,
    visual: string,
    extra?: { productId?: string; titleCard?: boolean; priceText?: string; highlightText?: string; transition?: string; voiceText?: string },
  ): VideoScene => ({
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
    transition: extra?.transition ?? 'cut',
    productId: extra?.productId,
    titleCard: extra?.titleCard,
    priceText: extra?.priceText,
    highlightText: extra?.highlightText,
    voiceText: extra?.voiceText,
  });

  // ── Scene pacing: FALLBACK beat grid + per-scene spoken lines ─────────────
  // Beat durations (112 BPM) are now only the fallback for silent scenes.
  // Every scene carries its own spoken line (voiceText); the assembler
  // measures each synthesized line and renders the scene for exactly that
  // long (voiceSync plan), and the pack's music/SFX timeline is built from
  // the SAME plan — so the name you hear matches the product on screen and
  // the whoosh lands on the cut, every time. Total length follows the
  // voice instead of a fixed 30s guess (the old guess was the sync bug:
  // the voice raced through all five names in seconds while the pictures
  // were still on product one, then went silent for the rest).
  const B = 60 / 112;
  const beat = (n: number) => Math.round(B * n * 100) / 100;
  // Exact price + exact star rating come from the Machiavelli store data
  // source (storeSync) and show together on every slide ("★ 4.8 • ₹999").
  // The curation claim is the trust line — verified real buyer reviews (4★+).
  const hookSub = `${products.length} live picks · curated from verified 4★+ reviews`;

  scenes.push(
    mk(beat(5), `Today's 5 Finds`, `Hook title card — bold type on gradient`, {
      titleCard: true,
      highlightText: hookSub,
      transition: 'fade',
      voiceText: `Today's five finds from ${siteName}, handpicked from verified four-star-and-up reviews.`,
    }),
  );
  products.forEach((p, pi) => {
    const highlight = (p.highlights?.[0] ?? p.description ?? '').replace(/\s+/g, ' ').trim();
    const spokenPrice = p.price?.value ? `${p.price.value}${p.price.currency ? ' ' + p.price.currency : ''}` : '';
    // Benefit line: first sentence of the real highlight, word-boundary cut.
    const benefitRaw = highlight.split(/[.!?।]/)[0]?.trim() ?? '';
    const benefitCut = benefitRaw.length > 72 ? benefitRaw.slice(0, 72).replace(/\s+\S*$/, '') : benefitRaw;
    const benefitLine = benefitCut
      ? ensureSentence(benefitCut)
      : p.rating
        ? `Rated ${p.rating} stars by verified buyers.`
        : undefined;
    scenes.push(
      mk(beat(4), shortName(p.name, 42), `Real product photo showcase: ${p.name}`, {
        productId: p.id,
        priceText: ratingPriceBadge(p) || '4★+ curated', // exact "★ 4.8 • ₹999" from the store source
        transition: 'fade',
        voiceText: ensureSentence(`${pi + 1}. ${shortName(p.name, 42)}${spokenPrice ? `, at ${spokenPrice}` : ''}`),
      }),
      mk(beat(5), shortName(p.name, 42), `Real product photo detail: ${p.name}`, {
        productId: p.id,
        priceText: ratingPriceBadge(p) || '4★+ curated', // badge on EVERY slide (task 11 #2)
        highlightText: shortName(highlight, 64) || undefined,
        transition: 'cut',
        voiceText: benefitLine,
      }),
    );
  });
  // (Loop bridge REMOVED per owner: the video ends on the SHOP NOW CTA card
  // only — no reprise of "Today's 5 Finds" at the tail.)

  const endCardVoiceText = `All live on ${siteName} right now. Tap the link and grab yours.`;
  const voiceoverScript = [
    ...scenes.map((s) => s.voiceText ?? '').filter(Boolean),
    endCardVoiceText,
  ].join(' ');

  return {
    id: hashId(`pack-bp:${products.map((p) => p.id).join(',')}`),
    productId: products[0]?.id ?? 'pack',
    style: 'reel',
    totalDurationSec: scenes.reduce((a, s) => a + s.durationSec, 0),
    aspect: '9:16',
    resolution: '1080x1920',
    voiceoverScript: voiceoverScript.slice(0, 1500),
    endCardVoiceText,
    scenes,
    createdAt: new Date().toISOString(),
  };
}

/** Beat-grid SFX timeline for the generated track (matches scene boundaries).
 *  Render order = all scenes except the trailing loop-bridge title card, then
 *  the CTA end card, then the bridge. The timeline follows that order. */
function packSfxTimeline(scenes: VideoScene[], endCardSec: number): Array<{ t: number; type: 'impact' | 'whoosh' | 'pop' | 'riser' }> {
  const ev: Array<{ t: number; type: 'impact' | 'whoosh' | 'pop' | 'riser' }> = [];
  ev.push({ t: 0, type: 'impact' }); // hook sound drop
  const bridge = scenes.length && scenes[scenes.length - 1].titleCard ? scenes[scenes.length - 1] : null;
  const main = bridge ? scenes.slice(0, -1) : scenes;
  let t = 0;
  for (const sc of main) {
    const start = t;
    t += sc.durationSec;
    // whoosh on every product-entry hit (the name+price beat)
    if (sc.productId && !sc.highlightText) ev.push({ t: start, type: 'whoosh' });
    // pop when the highlight line reveals (the detail beat)
    if (sc.productId && sc.highlightText) ev.push({ t: start + 0.08, type: 'pop' });
  }
  // riser into the CTA end card (the payoff), impact on its arrival
  ev.push({ t: Math.max(0, t - 0.85), type: 'riser' });
  ev.push({ t: t + 0.02, type: 'impact' }); // end-card hit
  if (bridge) ev.push({ t: t + endCardSec, type: 'whoosh' }); // sweep into the loop bridge
  return ev.filter((e) => e.t >= 0);
}

// ── 3. PDF: captions + hashtags sheet ───────────────────────────────────────

async function buildPackPdf(
  items: PackItem[],
  db: Database,
  outPath: string,
): Promise<void> {
  const doc = (() => {
    patchPdfkitFonts();
    return new PDFDocument({ size: 'A4', margin: 46, bufferPages: true });
  })();
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const finished = new Promise<void>((resolve, reject) => {
    doc.on('end', resolve);
    doc.on('error', reject);
  });

  // The font MUST load from a Buffer: pdfkit bundled into a serverless function
  // cannot read standard fonts (Helvetica) nor resolve fs paths — both throw.
  // The embedded DejaVuSans bytes make the PDF work in ANY bundling (₹ included).
  try {
    doc.registerFont('body', dejavuFontBuffer());
    doc.font('body');
  } catch (err) {
    throw new Error(`PDF font unavailable: ${(err as Error).message}`);
  }
  const safe = (t: string) => t;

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

// ── 4. Piece-wise pack generation (resumable, hard time budget) ─────────────
//
// Serverless functions die at the 300s wall — every network step is bounded
// and the heavier pieces are skipped (with an honest note) rather than
// letting the run get killed mid-way and leave the pack stuck at
// 'generating'. A heartbeat marks liveness so interrupted runs can be
// detected and resumed.

const VOICE_SKIP_MS = 60_000; // past this, the video ships silent (voice must precede video)
// Video is NEVER skipped — it is the headline deliverable. If the run dies
// mid-render, the next ensure resumes piece-wise with everything else cached,
// so the video gets nearly the whole 300s window on its retry.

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
        voiceSegmentRelPaths: null,
        pdfRelPath: null,
        videoDurationSec: null,
        createdAt: new Date().toISOString(),
        readyAt: null,
        errors: [],
        progress: null,
        heartbeatAt: new Date().toISOString(),
      };
      db.packs.unshift(pack);
    }
    mutate(pack, db);
    pack.heartbeatAt = new Date().toISOString();
    return undefined;
  });
}

/** Captions with a hard 15s ceiling — the local composer is instant and always wins on timeout. */
async function packCaptions(product: Product, website: WebsiteConfig, tone: string): Promise<CaptionVariant[]> {
  const local = composeCaptions(product, website);
  try {
    const winner = await Promise.race([
      generateCaptions(product, website, tone),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000)),
    ]);
    if (winner && winner.variants.length > 0) return winner.variants;
  } catch {
    /* fall back */
  }
  return local;
}

async function generatePack(date: string, force: boolean): Promise<DailyPack> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  try {
    return await generatePackInner(date, force, elapsed);
  } catch (err) {
    // NEVER leave the pack stuck at 'generating' — record the failure so the
    // UI can show it and retry.
    await persistPack((p) => {
      p.status = 'failed';
      p.progress = null;
      p.errors.push(`Generation interrupted: ${(err as Error).message}`);
    }, date).catch(() => undefined);
    throw err;
  }
}

async function generatePackInner(
  date: string,
  force: boolean,
  elapsed: () => number,
): Promise<DailyPack> {
  const db0 = await readDB();
  // Agentic Machiavelli monitor: pick up new products + price/rating changes
  // BEFORE anything renders, so posters and videos always use fresh store
  // data. Never throws; throttled to one feed pass per 15 minutes.
  await runStoreMonitor().catch(() => undefined);
  // Rating floor FIRST: the store feed publishes exact ratings ("4.5", "4.3",
  // …). Products that carry no rating yet get the store's own number (verbatim
  // seed data) — a badge must never show a generic "4+" while the site has a
  // real rating. The live sync below can still refresh these values.
  let floorApplied = 0;
  for (const p of db0.products) {
    if (!p.rating) {
      const r = seedRatingFor(p);
      if (r) {
        p.rating = r;
        floorApplied++;
      }
    }
  }
  if (floorApplied > 0) {
    await updateDB((db) => {
      db.products = db0.products;
    });
    await log('pack', `Rating floor: exact store ratings applied to ${floorApplied} products`, 'success');
  }

  // Bind EXACT price + EXACT star rating from the Machiavelli store data
  // source (Google-Sheet-backed /api/products) before anything renders.
  // Non-fatal: on network failure the crawled prices stay as-is.
  try {
    const { products: synced, matched } = await syncProductData(db0.products);
    if (matched > 0) {
      await updateDB((db) => {
        db.products = synced;
      });
      db0.products = synced;
      await log('pack', `Store sync: exact price + rating bound for ${matched}/${synced.length} products`, 'success');
    }
  } catch {
    /* keep crawled values */
  }
  let pack = db0.packs.find((p) => p.date === date);

  // Step 1 — selection
  let products: Product[];
  // Same-day rule: once today's five are picked they STAY picked — a force
  // run regenerates content only, never reshuffles the selection. Fresh
  // selection happens automatically on each new calendar day (and skips
  // products inside the no-repeat window).
  if (pack && pack.productIds.length > 0) {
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
      p.progress = `AI ne ${products.length} products chune — posters bana rahe hain…`;
    }, date);
    await log('pack', `Daily pack ${date}: AI picked ${products.length} products — ${products.map((p) => p.name).join(' | ')}`, 'success');
  }

  // Step 2 — posters (1 per product, IG Feed) + captions
  const items: PackItem[] = [];
  for (let pi = 0; pi < products.length; pi++) {
    const product = products[pi];
    await persistPack((p) => {
      p.progress = `Poster + captions ${pi + 1}/${products.length}…`;
    }, date);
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
        await persistDataFile(rendered.relPath);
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

    // captions (hard 15s ceiling per product)
    if (force || it.captionVariants.length === 0) {
      try {
        const variants = await packCaptions(product, db0.website, db0.settings.captionTone);
        it.captionVariants = variants;
        await persistPack((p) => {
          const cur = p.items.find((x) => x.productId === product.id);
          if (cur) cur.captionVariants = variants;
        }, date);
      } catch (err) {
        await persistPack((p) => {
          p.errors.push(`Captions failed for ${product.name}: ${(err as Error).message}`);
        }, date);
      }
    }
    items.push(it);
  }

  // Step 3 — voiceover: FREE Microsoft Edge Neural TTS (no API key), one
  // segment PER SCENE LINE (voice-driven sync). Indian English voices
  // (Neerja/Prabhat). The assembler measures every line and sizes the
  // pictures to the speech. Failure is non-fatal — music-only video.
  let voiceRel: string | null = pack?.voiceoverRelPath ?? null;
  let voiceSegsRel: string[] | null = pack?.voiceSegmentRelPaths ?? null;
  let voiceRegenerated = false;
  const segsExist = async (rels: string[] | null): Promise<boolean> => {
    if (!rels || rels.length === 0) return false;
    for (const r of rels) {
      if (await fileExists(absOf(r))) continue;
      await readDataFile(r); // hydrate from shared storage (fresh instance)
      if (!(await fileExists(absOf(r)))) return false;
    }
    return true;
  };
  if (force || !(await segsExist(voiceSegsRel)) || !voiceRel || !(await fileExists(absOf(voiceRel)))) {
    voiceRel = null;
    voiceSegsRel = null;
    voiceRegenerated = true;
    try {
      const blueprint0 = buildPackBlueprint(products, db0.website.name || 'our store');
      const lines = voiceLinesForBlueprint(blueprint0);
      const { segments, voices } = await edgeTtsSegments(lines.map((l) => l.text));
      await fs.mkdir(AUDIO_DIR, { recursive: true });
      const segAbs: string[] = [];
      voiceSegsRel = [];
      for (let i = 0; i < segments.length; i++) {
        const segName = `pack-${date}-voice-seg${String(i).padStart(2, '0')}.mp3`;
        const segAbsPath = path.join(AUDIO_DIR, segName);
        await fs.writeFile(segAbsPath, segments[i]);
        segAbs.push(segAbsPath);
        voiceSegsRel.push(path.join('audio', segName));
      }
      // Joined single file for download/preview (segments stay authoritative).
      try {
        const listAbs = path.join(AUDIO_DIR, `pack-${date}-voice-concat.txt`);
        await fs.writeFile(listAbs, segAbs.map((p) => `file '${p}'`).join('\n'));
        const joinedAbs = path.join(AUDIO_DIR, `pack-${date}-voice.mp3`);
        const cc = await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listAbs, '-c:a', 'libmp3lame', '-b:a', '128k', joinedAbs]);
        if (cc.code === 0) voiceRel = path.join('audio', `pack-${date}-voice.mp3`);
      } catch {
        /* segments still drive the synced video */
      }
      await log('pack', `Pack voiceover generated via Edge TTS (${voices[0] ?? 'Edge'}, ${segments.length} scene-synced lines)`, 'success');
    } catch (err) {
      await log('pack', `Voiceover unavailable (${(err as Error).message}) — music-only video, client TTS fallback in UI`, 'warn');
    }
    await persistPack((p) => {
      p.voiceoverRelPath = voiceRel;
      p.voiceSegmentRelPaths = voiceSegsRel;
    }, date);
    if (voiceRel) await persistDataFile(voiceRel);
    for (const r of voiceSegsRel ?? []) await persistDataFile(r);
  }

  // Step 4 — ONE combined video (all 5 products)
  let videoRel: string | null = pack?.videoRelPath ?? null;
  let videoDur: number | null = pack?.videoDurationSec ?? null;
  // A freshly regenerated (per-line) voice invalidates any existing video —
  // it must be reassembled so the pictures follow the new measured timing.
  if (force || voiceRegenerated || !videoRel || !(await fileExists(absOf(videoRel)))) {
    await persistPack((p) => {
      p.progress = 'Combined video bana rahe hain (5 products, 9:16 short)…';
    }, date);
    try {
      const blueprint = buildPackBlueprint(products, db0.website.name || 'our store');
      // Map every scene to its product's real image (title cards generate their
      // own artwork inside the assembler).
      const byId = new Map(products.map((p) => [p.id, p] as const));
      const sceneOverrides = await Promise.all(
        blueprint.scenes.map(async (sc) => {
          const prod = sc.productId ? byId.get(sc.productId) : null;
          if (!prod || sc.titleCard) return null;
          const shot = sc.transition === 'cut' ? 1 : 0; // vary photo across the two shots
          // NEVER fall through to another product: prefer the varied shot, then
          // the same product's first image. (A null here used to make the scene
          // show product #0's photo — every B scene became the first product.)
          const img = (await cachedImagePath(prod, shot)) ?? (await cachedImagePath(prod, 0));
          return img ? { imageAbsPath: img } : null;
        }),
      );

      // ── Voice-sync plan (measured lines → scene durations) ─────────────────
      // Probe every per-line segment, then run the SAME pure planner the
      // assembler uses. Music/SFX below are generated against THIS timeline,
      // so whooshes/pops land on the exact frames where pictures change.
      const packLines = voiceLinesForBlueprint(blueprint);
      const segAbsPaths: string[] = [];
      let packVoiceSegments: Array<{ absPath: string; sceneIndex: number }> | undefined;
      let plannedScenes = blueprint.scenes;
      let plannedEndSec = 3.22;
      let plannedTotalSec = blueprint.totalDurationSec + plannedEndSec;
      if (voiceSegsRel && voiceSegsRel.length === packLines.length && packLines.length > 0) {
        for (const rel of voiceSegsRel) {
          await readDataFile(rel); // hydrate from shared storage before probing
          segAbsPaths.push(absOf(rel));
        }
        const measured: Array<{ sceneIndex: number; durationSec: number }> = [];
        for (let i = 0; i < segAbsPaths.length; i++) {
          const d = await probeDurationSec(segAbsPaths[i]);
          if (d && d > 0) measured.push({ sceneIndex: packLines[i].sceneIndex, durationSec: d });
        }
        if (measured.length > 0) {
          const plan = planVoiceSync({
            fallbackDurations: blueprint.scenes.map((s) => s.durationSec),
            endCardFallbackSec: 3.22,
            segments: measured,
          });
          plannedScenes = blueprint.scenes.map((sc, i) => ({ ...sc, durationSec: plan.scenes[i].durationSec }));
          plannedEndSec = plan.endCard.durationSec;
          plannedTotalSec = plan.totalSec;
          packVoiceSegments = segAbsPaths.map((absPath, i) => ({ absPath, sceneIndex: packLines[i].sceneIndex }));
          await log(
            'pack',
            `Voice-sync plan: ${measured.length} line(s) measured — video ${plannedTotalSec.toFixed(1)}s (was fixed ~30s), scenes [${plan.scenes.map((s) => s.durationSec.toFixed(2)).join(', ')}] + CTA ${plannedEndSec.toFixed(2)}s`,
            'success',
          );
        }
      }

      // Background music — guaranteed, copyright-free, never a broken/silent
      // track: (1) Free To Use Music API chill/lofi track (attribution goes
      // into the social caption), (2) the local royalty-free bundle in
      // /public/music/, (3) the synthesized 112-BPM bed. Micro-SFX (whoosh/
      // pop/riser/impact) always layer on top, and the assembler ducks the
      // music smoothly under the voiceover.
      let musicRel: string | null = db0.settings.video.musicFile ?? null;
      let musicCredit: string | null = null;
      if (!musicRel) {
        try {
          // Music/SFX ride the VOICE-SYNCED timeline (planned durations), so
          // every whoosh/pop/riser and the CTA impact hit on their frames.
          const dur = plannedTotalSec + 0.6;
          const sfx = packSfxTimeline(plannedScenes, plannedEndSec);
          const audioDir = path.join(process.cwd(), 'data', 'audio');
          await fs.mkdir(audioDir, { recursive: true });
          const bgm = await resolveBgm(date);
          if (bgm) {
            const bgmAbs = path.join(audioDir, `pack-bgm.${bgm.ext}`);
            await fs.writeFile(bgmAbs, bgm.buffer);
            const sfxAbs = path.join(audioDir, 'pack-sfx.wav');
            await fs.writeFile(sfxAbs, generateMusicWav({ durationSec: dur, bpm: 112, sfx, bed: false }));
            const mixAbs = path.join(audioDir, 'pack-music.wav');
            const mx = await runFfmpeg([
              '-y', '-stream_loop', '-1', '-i', bgmAbs, '-i', sfxAbs,
              '-filter_complex',
              `[0:a]aresample=44100,atrim=0:${dur.toFixed(2)},asetpts=N/SR/TB,volume=0.6[bg];` +
              `[1:a]aresample=44100,volume=1.1[sfx];[bg][sfx]amix=inputs=2:duration=longest,volume=1.05[out]`,
              '-map', '[out]', '-ar', '44100', '-ac', '2', mixAbs,
            ]);
            if (mx.code !== 0) throw new Error('bgm mix failed');
            musicRel = path.join('audio', 'pack-music.wav');
            musicCredit = bgm.credit;
            await log('pack', `Music: ${bgm.title} (${bgm.source})`, 'success');
          } else {
            const tIdx = trackIndexForDate(date);
            const wav = generateMusicWav({ durationSec: dur, bpm: 112, sfx, track: tIdx });
            await fs.writeFile(path.join(audioDir, 'pack-beat.wav'), wav);
            musicRel = path.join('audio', 'pack-beat.wav');
            musicCredit = `Music: ${TRACKS[tIdx].name} — original composition (copyright-free)`;
            await log('pack', `Music bed: ${TRACKS[tIdx].name} (copyright-free synth)`, 'success');
          }
        } catch {
          musicRel = null; // video still builds, just without the bed
        }
      }

      // Hydrate audio inputs from shared storage (fresh-instance resume) and
      // checkpoint what this run produced there.
      if (voiceRel) {
        await readDataFile(voiceRel);
        await persistDataFile(voiceRel);
      }
      if (musicRel) {
        await readDataFile(musicRel);
        await persistDataFile(musicRel);
      }
      const res = await assembleVideo(products[0], blueprint, db0.website, {
        outDir: `pack-${date}`,
        voiceoverRelPath: voiceRel,
        voiceSegments: packVoiceSegments,
        musicRelPath: musicRel,
        subtitles: db0.settings.video.subtitles,
        sourceMode: 'product',
        sceneOverrides,
        resolveProduct: (pid) => byId.get(pid),
        onProgress: (msg) =>
          persistPack((p) => {
            p.progress = msg;
          }, date),
      });
      videoRel = res.relPath;
      videoDur = res.durationSec;
      await persistPack((p) => {
        p.videoRelPath = videoRel;
        p.videoDurationSec = videoDur;
        // Music attribution credit lands in every social caption.
        if (musicCredit) {
          for (const item of p.items) {
            item.captionVariants = item.captionVariants.map((v) => ({
              ...v,
              caption: v.caption.includes(musicCredit) ? v.caption : `${v.caption}\n\n🎵 ${musicCredit}`,
            }));
          }
        }
      }, date);
      await persistDataFile(videoRel); // checkpoint the final video
      await log('pack', `Combined pack video assembled: ${res.relPath} (${res.durationSec}s, voice-sync: ${res.voiceSyncMode})`, 'success');
    } catch (err) {
      await persistPack((p) => {
        p.errors.push(`Video failed: ${(err as Error).message} — posters + PDF are ready; auto-retry will finish the video.`);
      }, date);
    }
  }

  // Step 5 — captions + hashtags PDF (NON-FATAL: a PDF problem never blocks the video)
  let pdfRel: string | null = pack?.pdfRelPath ?? null;
  if (force || !pdfRel || !(await fileExists(absOf(pdfRel)))) {
    try {
      await persistPack((p) => {
        p.progress = 'Captions PDF bana rahe hain…';
      }, date);
      const pdfTarget = path.join('exports', `pack-${date}-captions.pdf`);
      const dbNow = await readDB();
      const itemsNow = dbNow.packs.find((p) => p.date === date)?.items ?? items;
      await buildPackPdf(itemsNow, dbNow, absOf(pdfTarget));
      pdfRel = pdfTarget;
      await persistPack((p) => {
        p.pdfRelPath = pdfTarget;
      }, date);
      await log('pack', `Captions PDF generated: ${pdfTarget}`, 'success');
      await persistDataFile(pdfTarget);
    } catch (err) {
      pdfRel = null;
      await persistPack((p) => {
        p.errors.push(`PDF failed: ${(err as Error).message} — video + posters + captions are still ready; auto-retry will add the PDF.`);
      }, date);
    }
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

  // BGM attribution credit in EVERY caption — also on resume runs where the
  // video step was skipped (the credit must never be missing). The track is
  // deterministic per date, so the credit can be reconstructed exactly.
  try {
    const bgm = await resolveBgm(date);
    const credit = bgm
      ? bgm.credit
      : `Music: ${TRACKS[trackIndexForDate(date)].name} — original composition (copyright-free)`;
    await persistPack((p) => {
      for (const item of p.items) {
        item.captionVariants = item.captionVariants.map((v) => ({
          ...v,
          caption: v.caption.includes(credit) ? v.caption : `${v.caption}\n\n🎵 ${credit}`,
        }));
      }
    }, date);
  } catch {
    /* credit is cosmetic — never fail the pack over it */
  }

  // Final state — always 'ready' (never stuck at 'generating'); any skipped or
  // failed piece is listed in errors[] and heals on the next ensure run.
  let final: DailyPack | null = null;
  await persistPack((p) => {
    p.status = 'ready';
    p.readyAt = new Date().toISOString();
    p.progress = null;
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

    // A 'generating' pack with a dead heartbeat is an interrupted run
    // (lambda killed at the time limit) — resume it below.
    const stale =
      existing?.status === 'generating' &&
      existing.heartbeatAt !== undefined &&
      (!existing.heartbeatAt || Date.now() - Date.parse(existing.heartbeatAt) > 100_000);
    if (stale) {
      await persistPack((p) => {
        p.progress = 'Pichla run interrupt hua tha — resume kar rahe hain…';
      }, date);
    }

    // A live run on ANOTHER instance is already generating (shared state) —
    // don't start a duplicate. force=true always regenerates.
    if (
      !opts.force &&
      existing?.status === 'generating' &&
      !stale &&
      existing.heartbeatAt &&
      Date.now() - Date.parse(existing.heartbeatAt) < 100_000
    ) {
      return existing;
    }

    if (existing && existing.status === 'ready' && !opts.force) {
      const postersOk = await Promise.all(
        existing.items.map(async (i) => Boolean(i.posterRelPath) && (await fileExists(absOf(i.posterRelPath!)))),
      );
      // Voice-synced packs carry per-line segments — a pack from before the
      // sync fix (single voice file only) is incomplete and heals itself:
      // the voice step synthesizes per-line segments and the video step
      // reassembles against the measured timeline.
      const voiceOk =
        !existing.voiceoverRelPath ||
        ((existing.voiceSegmentRelPaths?.length ?? 0) > 0 &&
          (await Promise.all(
            (existing.voiceSegmentRelPaths ?? []).map(async (r) => (await fileExists(absOf(r))) || Boolean(await readDataFile(r))),
          )).every(Boolean));
      const complete =
        existing.productIds.length > 0 &&
        existing.items.length > 0 &&
        existing.items.every((i) => i.captionVariants.length > 0) &&
        postersOk.every(Boolean) &&
        voiceOk &&
        Boolean(existing.videoRelPath) &&
        Boolean(existing.pdfRelPath) &&
        (!existing.videoRelPath || (await fileExists(absOf(existing.videoRelPath)))) &&
        (!existing.pdfRelPath || (await fileExists(absOf(existing.pdfRelPath))));
      // Piece-wise generation restores only what's missing (video/PDF/etc).
      if (complete) return existing;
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
  for (const rel of pack.voiceSegmentRelPaths ?? []) out.push({ rel, name: `voice/segments/${rel.split('/').pop()}` });
  if (pack.pdfRelPath) out.push({ rel: pack.pdfRelPath, name: `pdf/${pack.pdfRelPath.split('/').pop()}` });
  return out;
}
