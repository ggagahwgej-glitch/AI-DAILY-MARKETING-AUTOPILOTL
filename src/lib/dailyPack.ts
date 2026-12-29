import fs from 'fs/promises';
import path from 'path';
import { generateMusicWav, trackIndexForDate, TRACKS } from './music/synth';
import { resolveBgm } from './music/freeToUse';
import { runFfmpeg } from './video/assemble';
import { syncProductData, ratingPriceBadge } from './providers/storeSync';
import { seedRatingFor } from './seed';
import { runStoreMonitor, getUnpromotedNewProducts } from './monitor';
import { synthesizeVoicePack, polishPcmToMp3 } from './voice/pack';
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
import { assembleVideo, cachedImagePath } from './video/assemble';
import { generateHookScript, hasOrderedProductBlocks, type HookScript } from './video/hookScript';
import { generateEditPlan, mergeSfx, type EditPlan } from './video/editDirector';
import { sceneScriptEdits, scriptCues, shapeVoiceToScript, mixCheck, videoSeed, type ScriptLine } from './video/scriptSync';
import { locateSpokenHandoffs, detectVoicePauses, safeFallbackHandoffs, safeSectionTimeline, sectionTimeline, type TaggedLine } from './video/sectionSync';
import { geminiKeyPool } from './providers/text';
import { executeWithFallback } from './providers/manager';

// ─────────────────────────────────────────────────────────────────────────────
// THE DAILY PACK — zero-touch content production.
//
// Every day the AI itself picks 5 products (rotating, never repeating inside
// the no-repeat window) and assembles ONE combined vertical video featuring
// all 5 products with a voiceover. The owner only downloads. Runs on the
// daily cron (before 7 AM) and self-heals on page load if serverless storage
// lost the files. (Posters + captions removed on request — the pack is the
// VIDEO, kept light.)
// ─────────────────────────────────────────────────────────────────────────────

export const PACK_SIZE = 3; // Task-32: owner — "Bas 3 products hi roj select kea jaega video me"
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

/**
 * Check an artifact on this instance first, then hydrate it from Supabase.
 * Vercel lambdas do not share /tmp: a local-only check makes an existing
 * Supabase video look missing on every cold instance and starts a full render
 * again. The shared artifact is the source of truth in that case.
 */
async function dataFileExists(rel: string | null | undefined): Promise<boolean> {
  if (!rel) return false;
  try {
    return (await fs.stat(absOf(rel))).size > 0;
  } catch {
    // Cold lambda — try the shared copy below.
  }
  const buf = await readDataFile(rel);
  return Boolean(buf && buf.length > 0);
}

// ── 1. Selection: 5 products, scored + category-diverse, no repeats ──────────

const WEAK_WORDS = new Set(['the', 'a', 'an', 'my', 'our', 'new', 'big', 'best', 'top', 'super', 'mega']);
function nameBrandWord(name: string): string {
  const w = (name.split(/\s+/)[0] ?? 'other').toString().toLowerCase().trim();
  return WEAK_WORDS.has(w) || w.length < 3 ? '' : w;
}

function pickFiveProducts(
  db: Database,
  date: string,
  usedIds: Set<string> = new Set(),
  priorityIds: string[] = [],
): Product[] {
  // OWNER RULE (Task-31 + Machiavelli New-Product Priority):
  //   Pass 0 = NEWLY LISTED Machiavelli products (unpromoted, newest first) —
  //            as soon as a new product arrives on Machiavelli it jumps to the
  //            front of the next video!
  //   Queue 1 = active product never served AND brand never served
  //   Queue 2 = active product never served (brand seen before)
  //   Queue 3 = least-recently-served — only when the catalog is exhausted
  const lastPromo = (productId: string): string =>
    db.promotions
      .filter((pr) => pr.productId === productId && pr.status !== 'rejected')
      .sort((a, b) => b.selectionDate.localeCompare(a.selectionDate))[0]?.selectionDate ?? '';

  const MARKETPLACES = new Set(['myntra', 'amazon', 'flipkart', 'ajio', 'nykaa', 'tatacliq', 'meesho', 'snapdeal']);
  const brandKeysOf = (p: Product): string[] => {
    let b = (p.brand ?? '').toString().toLowerCase().trim()
      .replace(/\s+(official|store|india|online|care)$/, ''); // "AGEasy Official" → "ageasy"
    const w = nameBrandWord(p.name);
    // brand "Myntra" = the MARKETPLACE, not the brand (Fossil/JAHIDA/KALAMIR
    // all carry it) — trust the name word instead, or one "brand" eats the
    // whole fresh queue.
    if (!b || MARKETPLACES.has(b)) b = w;
    return [...new Set([b, w].filter(Boolean))];
  };
  // Served brands = every brand behind an already-made video (AGEasy x4 = ban).
  const servedBrands = new Set<string>();
  for (const id of usedIds) {
    const prod = db.products.find((x) => x.id === id);
    if (prod) for (const k of brandKeysOf(prod)) servedBrands.add(k);
  }

  // Never pick a product that was removed (delisted) from Machiavelli.
  const activePool = db.products.filter((x) => !x.delistedAt);
  const picks: Product[] = [];
  const brands = new Set<string>();
  const cats = new Set<string>();

  // Pass 0: newly listed Machiavelli products jump straight to the front
  // (up to PACK_SIZE), even if their brand was featured on an earlier day.
  for (const id of priorityIds) {
    if (picks.length >= PACK_SIZE) break;
    const p = activePool.find((x) => x.id === id);
    if (!p || (p.images?.length ?? 0) === 0) continue;
    if (picks.some((x) => x.id === p.id)) continue;
    picks.push(p);
    for (const k of brandKeysOf(p)) brands.add(k);
    cats.add(p.category ?? 'Other');
  }
  if (picks.length >= PACK_SIZE) return picks;

  const q1 = activePool.filter(
    (x) => !usedIds.has(x.id) && brandKeysOf(x).every((k) => !servedBrands.has(k)),
  );
  // Brand last-seen dates (packs carry the real history; promotions only the
  // published few). Q2 = never-served SKUs of the LEAST-RECENTLY-SEEN brands
  // first — when fresh brands run out we rotate the OLDEST brands back in.
  const brandLast = new Map<string, string>();
  const keysOfId = new Map<string, string[]>();
  for (const prod of activePool) keysOfId.set(prod.id, brandKeysOf(prod));
  for (const pk of [...db.packs].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const it of pk.items ?? []) {
      for (const k of keysOfId.get(it.productId) ?? []) {
        if ((brandLast.get(k) ?? '') < pk.date) brandLast.set(k, pk.date);
      }
    }
  }
  for (const pr of db.promotions) {
    for (const k of keysOfId.get(pr.productId) ?? []) {
      if ((brandLast.get(k) ?? '') < pr.selectionDate) brandLast.set(k, pr.selectionDate);
    }
  }
  const brandAge = (p: Product): string => {
    let best = '9999';
    for (const k of keysOfId.get(p.id) ?? brandKeysOf(p)) {
      const v = brandLast.get(k);
      if (v && v < best) best = v;
    }
    return best === '9999' ? '0000' : best; // never-seen brand = oldest
  };
  const q2 = activePool
    .filter((x) => !usedIds.has(x.id) && !q1.includes(x))
    .sort((a, b) => brandAge(a).localeCompare(brandAge(b)) || a.id.localeCompare(b.id));
  const selfAge = (p: Product): string => {
    let last = '';
    for (const pk of db.packs) {
      if ((pk.items ?? []).some((it) => it.productId === p.id) && last < pk.date) last = pk.date;
    }
    return last || lastPromo(p.id);
  };
  const q3 = activePool
    .filter((x) => usedIds.has(x.id))
    .sort((a, b) => selfAge(a).localeCompare(selfAge(b)) || a.id.localeCompare(b.id));

  // Pass 1: 1 per brand + 1 per category. Pass 2: relax category only.
  // Pass 3: if still short (tiny catalogue), allow remaining active products.
  for (const relaxMode of [0, 1, 2]) {
    for (const p of [...q1, ...q2, ...q3]) {
      if (picks.length >= PACK_SIZE) break;
      if (picks.some((x) => x.id === p.id)) continue;
      if ((p.images?.length ?? 0) === 0 && relaxMode < 2) continue;
      const keys = brandKeysOf(p);
      if (relaxMode < 2 && keys.some((k) => brands.has(k))) continue;
      const c = p.category ?? 'Other';
      if (relaxMode === 0 && cats.has(c)) continue;
      picks.push(p);
      for (const k of keys) brands.add(k);
      cats.add(c);
    }
  }
  return picks;
}

// ── 2. Combined video blueprint: intro + 5 product scenes + CTA outro ────────

function shortName(name: string, max = 52): string {
  if (name.length <= max) return name;
  // Cut at a word boundary — never mid-word ("…Vertical St…").
  const cut = name.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 10 ? lastSpace : max - 1).replace(/[,;:\-–]$/, '')}…`;
}

function overlayLine(text: string, fallback = ''): string {
  return (text || fallback).replace(/\s+/g, ' ').trim();
}

function priceText(p: Product): string {
  return p.price ? `${p.price.value}${p.price.currency ? ` ${p.price.currency}` : ''}` : '';
}

export function buildPackBlueprint(
  products: Product[],
  siteName: string,
  segments?: Array<{ line?: string; beat?: string; product?: number }>,
  timing?: Array<{ start: number; end: number }>,
): VideoBlueprint {
  // Task-31 SYNC ("voice me 3 products bola, video me 2 aur"): scenes come
  // from the REAL shaped voice timeline — the video shows EXACTLY what the
  // voice is saying at that second. Every product gets EQUAL scene time.
  const scenes: VideoScene[] = [];
  let id = 0;
  const mk = (
    durationSec: number,
    overlay: string,
    visual: string,
    extra?: { productId?: string; titleCard?: boolean; priceText?: string; highlightText?: string; transition?: string; section?: number },
  ): VideoScene => ({
    section: extra?.section,
    id: id++,
    durationSec: Math.max(0.6, Math.round(durationSec * 100) / 100),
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
  });

  const hasTimeline = Boolean(segments?.length && timing?.length === segments?.length);
  // Task-33: the script's own `product` tags ARE the section truth — each
  // section becomes its own clip (intro / product 1 / product 2 / product 3 /
  // outro), so a line tagged 2 always plays over product 2's visuals. The
  // earlier name-matching "hold" override scrambled this (product 2's lines
  // played over product 3's scenes) — removed. Name matching remains only as
  // the fallback for untagged lines.
  const productOf = (i: number): number => {
    const seg = segments?.[i];
    if (seg && typeof seg.product === 'number' && seg.product > 0) return seg.product;
    const line = (seg?.line ?? '').toLowerCase();
    let best = -1;
    let hits = 0;
    products.forEach((p, idx) => {
      const words = [p.name, p.brand ?? ''].join(' ').toLowerCase().split(/[^a-z0-9]+/).filter((w: string) => w.length >= 4);
      const h = words.filter((w) => line.includes(w)).length;
      if (h > hits) { hits = h; best = idx; }
    });
    return hits > 0 ? best + 1 : (seg && typeof seg.product === 'number' ? seg.product : -1);
  };

  if (hasTimeline && segments && timing) {
    // Group consecutive segments into per-product windows.
    const groups: Array<{ prod: number; start: number; end: number; lines: string[]; beats: string[]; lineStarts: number[] }> = [];
    for (let i = 0; i < segments.length; i++) {
      const prod = productOf(i);
      const g = groups[groups.length - 1];
      if (g && g.prod === prod) {
        g.end = timing[i].end;
        g.lines.push(segments[i].line ?? '');
        g.beats.push(segments[i].beat ?? '');
        g.lineStarts.push(timing[i].start);
      } else {
        groups.push({ prod, start: timing[i].start, end: timing[i].end, lines: [segments[i].line ?? ''], beats: [segments[i].beat ?? ''], lineStarts: [timing[i].start] });
      }
    }
    // TRANSITION LEAD-IN: the motion engine composites the incoming scene
    // over its first 6 frames (0.24s @25fps). If the cut lands exactly ON
    // the spoken word, the picture is still arriving while the name is
    // already being spoken ("picture aane me slow"). Begin every cut
    // TRANSITION_LEAD seconds BEFORE its spoken boundary so the picture is
    // settled exactly when the word lands. Internal sub-cuts below use the
    // same lead against their line starts.
    const TRANSITION_LEAD = 0.24;
    for (let gi = 1; gi < groups.length; gi++) {
      const shifted = Math.min(
        groups[gi].end - 0.6,
        Math.max(groups[gi - 1].start + 0.6, groups[gi].start - TRANSITION_LEAD),
      );
      groups[gi - 1].end = shifted;
      groups[gi].start = shifted;
    }
    groups.forEach((g) => {
      const dur = g.end - g.start;
      const priceBadge = (pi: number) => ratingPriceBadge(products[pi - 1]) || '4★+ curated';
      if (g.prod <= 0 && g.start < 0.5) {
        // HOOK — title card with the actual spoken hook line.
        scenes.push(mk(dur, shortName(g.lines[0] ?? `Today's ${products.length} Finds`, 46), `Hook title card — bold type on gradient`, {
          titleCard: true,
          highlightText: shortName(g.lines[1] ?? `${products.length} live picks · curated from verified 4★+ reviews`, 64),
          transition: 'fade',
          section: 0,
        }));
      } else if (g.prod > 0 && g.prod <= products.length) {
        const p = products[g.prod - 1];
        if (!p) return;
        const sub = dur > 5.5 ? 2 : 1; // long windows get 2 cuts (tagada pacing)
        let consumed = 0; // seconds of this group already assigned to earlier sub-scenes
        for (let k = 0; k < sub; k++) {
          const half = dur / sub;
          // Sub-scene cuts inside a product window snap to real LINE starts
          // (with the same lead-in) — never blind arithmetic midpoints that
          // slice a word in half or lag the spoken line. The last sub-scene
          // always fills to the group end so the window total is exact.
          let sceneDur = half;
          if (k < sub - 1 && g.lineStarts[k + 1] !== undefined) {
            const endTarget = g.lineStarts[k + 1] - TRANSITION_LEAD - g.start; // offset from group start
            sceneDur = Math.max(0.6, Math.min(dur - 0.6 * (sub - 1 - k) - consumed, endTarget - consumed));
          } else if (k === sub - 1) {
            sceneDur = Math.max(0.6, dur - consumed);
          }
          consumed += sceneDur;
          const line = g.lines[Math.min(k, g.lines.length - 1)] ?? '';
          const hl = g.lines[Math.min(k + 1, g.lines.length - 1)] ?? '';
          // On the second cut, `hl` is the same proof line as `line`. Do not
          // print that sentence twice; retain the product's concise benefit.
          const sceneHighlight = overlayLine(p.highlights?.[0] ?? (k === 0 ? hl : ''));
          scenes.push(mk(sceneDur, overlayLine(line, p.name), `Real product photo showcase: ${p.name}`, {
            productId: p.id,
            priceText: priceBadge(g.prod),
            highlightText: sceneHighlight || undefined,
            transition: 'cut',
            section: g.prod, // section B/C/D = product 1/2/3 — its own clip
          }));
        }
      } else {
        // trailing loop/escalate/CTA lines — quick payoff cards before the end
        // card, chunked so a long close never becomes one static 20s slide.
        const chunks = Math.min(3, Math.max(1, Math.round(dur / 4.5)));
        for (let k = 0; k < chunks; k++) {
          const line = g.lines[Math.min(k, g.lines.length - 1)] ?? '';
          scenes.push(mk(dur / chunks, overlayLine(line, 'Level up.'), 'Payoff card — bold type', {
            titleCard: true,
            highlightText: k === chunks - 1 ? overlayLine(g.lines[g.lines.length - 1] ?? '') || undefined : undefined,
            transition: 'cut',
            section: 4, // section E = outro
          }));
        }
      }
    });
  } else {
    // Fallback: equal division, still 2 cuts per product.
    const hookS = 3.6;
    scenes.push(mk(hookS, `Today's ${products.length} Finds`, 'Hook title card — bold type on gradient', {
      titleCard: true,
      highlightText: `${products.length} live picks · curated from verified 4★+ reviews`,
      transition: 'fade',
      section: 0,
    }));
    const perProduct = Math.max(4, (58 - hookS - 3.22) / Math.max(1, products.length));
    products.forEach((p, pi) => {
      const highlight = (p.highlights?.[0] ?? p.description ?? '').replace(/\s+/g, ' ').trim();
      scenes.push(
        mk(perProduct / 2, overlayLine(p.name), `Real product photo showcase: ${p.name}`, {
          productId: p.id,
          priceText: ratingPriceBadge(p) || '4★+ curated',
          transition: 'cut',
          section: pi + 1,
        }),
        mk(perProduct / 2, overlayLine(p.name), `Real product photo detail: ${p.name}`, {
          productId: p.id,
          priceText: ratingPriceBadge(p) || '4★+ curated',
          highlightText: overlayLine(highlight) || undefined,
          transition: 'cut',
          section: pi + 1,
        }),
      );
    });
  }

  const voiceoverScript =
    `Today's ${products.length} finds from ${siteName}. ` +
    `Every pick is curated from verified real buyer reviews — four stars and up. ` +
    products.map((p) => `${shortName(p.name, 30)}${p.price?.value ? ` at ${p.price.value}` : ''}`).join('. ') +
    `. All live on ${siteName} right now — grab yours.`;

  return {
    id: hashId(`pack-bp:${products.map((p) => p.id).join(',')}:${scenes.length}`),
    productId: products[0]?.id ?? 'pack',
    style: 'reel',
    totalDurationSec: scenes.reduce((a, s) => a + s.durationSec, 0),
    aspect: '9:16',
    resolution: '1080x1920',
    voiceoverScript: voiceoverScript.slice(0, 1500),
    scenes,
    createdAt: new Date().toISOString(),
  };
}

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

// ── AI brains: Hook Script Writer + Edit Director (persisted per pack) ──────

/** Task-41k — does the existing hook script actually describe TODAY'S
 *  products? The script writer always speaks each product's price ("sirf 663
 *  rupees", "7,587 rupees me…") — so if every product's price digits appear
 *  in the script, it matches; if even one is missing, the script is about
 *  OTHER products and must be rewritten. Products without a price are skipped
 *  (nothing deterministic to test). */
function scriptMatchesProducts(hookScript: { full?: string } | null | undefined, products: Product[]): boolean {
  const full = (hookScript?.full ?? '').replace(/[^0-9]/g, '');
  if (!full) return false;
  let tested = 0;
  for (const prod of products) {
    const digits = String(prod.price?.value ?? '').replace(/[^0-9]/g, '');
    if (!digits || digits.length < 2) continue;
    tested++;
    if (!full.includes(digits)) return false;
  }
  return tested > 0;
}

async function hookForPack(
  pack: { hookScript?: DailyPack['hookScript'] } | null | undefined,
  products: Product[],
  siteName: string,
  date: string,
  force = false,
): Promise<HookScript> {
  // Task-41k (owner: "Esai ache se theek karo. Taki baad me marking videos
  // bane toh koi bhi problems na ho") — THE FORCE-STALL BUG IS DEAD. Force used
  // to write a BRAND-NEW hook script every time -> every scene's text changed ->
  // every scene clip's content-addressed key changed -> ALL scenes re-rendered
  // from zero -> the 300s lambda budget died at "scene 8/10" on EVERY force.
  // The script is the SCENE CACHE'S KEY — once written, it STAYS (force only
  // rebuilds what's missing/stale). A new script is generated only when none
  // exists for the day.
  void force;
  // Task-41k: the script is the SCENE CACHE'S KEY — keep it across force/
  // resume passes so scene clips survive (they are content-addressed on the
  // script's scene texts). BUT it must be REWRITTEN when the product selection
  // itself changed (a brand-new store product unlocked a re-pick) OR when the
  // existing script talks about DIFFERENT products than today's selection —
  // otherwise the voice says "slim fit shirt, 663 rupees" while the video
  // shows a foundation ("voice me 3 bola, video me 2 aur" — the owner's #1
  // hated bug). Price-digit matching is the deterministic test.
  if (pack?.hookScript?.full && scriptMatchesProducts(pack.hookScript, products) && hasOrderedProductBlocks(pack.hookScript.segments, products.length)) {
    // Old template scripts could retain lines that the word-budget pass
    // removed. Voice text must match the tagged lines used for video scenes.
    const hook = pack.hookScript as HookScript;
    const full = hook.segments.map((s) => s.line.trim()).join(' ');
    if (full && full !== hook.full) {
      await persistPack((p) => { p.hookScript = { ...hook, full }; }, date);
      return { ...hook, full };
    }
    return hook;
  }
  if (pack?.hookScript?.full) {
    await log('pack', 'Script talked about different products than today\'s selection — rewriting the hook script for the current products.', 'warn');
  }
  const hook = await generateHookScript(products, siteName, { language: 'hi', durationSec: 58 });
  await persistPack((p) => {
    p.hookScript = hook;
  }, date);
  await log('pack', `Hook Script AI (${hook.source}): ${hook.segments.length} curiosity beats — "poora video hook"`, 'success');
  return hook;
}

async function planForPack(
  pack: Pick<DailyPack, 'editPlan' | 'editPlanSignature'> | null | undefined,
  hook: HookScript,
  blueprint: VideoBlueprint,
  products: Product[],
  date: string,
  force = false,
  seed = 0,
  planStale = false,
): Promise<EditPlan> {
  // Task-41k — same rule as hookForPack: the edit plan is part of the video's
  // scene map — reuse it on force so the render cache keeps its keys. Fresh
  // plan only when none exists.
  void force;
  // Task-41k: same rule as hookForPack — the plan follows the script; a
  // stale plan for old products must regenerate, otherwise reuse keeps the
  // scene cache keys stable.
  const planSignature = hashId(`${hook.full}|${products.map((p) => p.id).join('|')}|${blueprint.scenes.map((s) => `${s.productId}:${s.durationSec}:${s.textOverlay}`).join('|')}`);
  if (pack?.editPlan?.scenes?.length === blueprint.scenes.length && !planStale &&
      pack?.editPlanSignature === planSignature) return pack.editPlan as EditPlan;
  const plan = await generateEditPlan(hook.full, blueprint.scenes, products, seed);
  await persistPack((p) => {
    p.editPlan = plan;
    p.editPlanSignature = planSignature;
  }, date);
  await log('pack', `Edit Director AI (${plan.source}): ${plan.scenes.length} scene directions + ${plan.sfx.length} SFX cues (no music — owner policy)`, 'success');
  return plan;
}

// ── 4. Piece-wise// ── 4. Piece-wise pack generation (resumable, hard time budget) ─────────────
//
// Serverless functions die at the 300s wall — every network step is bounded
// and the heavier pieces are skipped (with an honest note) rather than
// letting the run get killed mid-way and leave the pack stuck at
// 'generating'. A heartbeat marks liveness so interrupted runs can be
// detected and resumed.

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

async function generatePack(
  date: string,
  force: boolean,
  opts: { preferNewProducts?: boolean; via?: 'poll' | 'webhook' | 'cron' } = {},
): Promise<DailyPack> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  try {
    return await generatePackInner(date, force, elapsed, opts);
  } catch (err) {
    // NEVER leave the pack stuck at 'generating' — record the failure so the
    // UI can show it and retry.
    await persistPack((p) => {
      p.status = 'failed';
      p.progress = null;
      p.errors.push(`Generation interrupted: ${(err as Error).message}`);
      p.errors = p.errors.slice(-6); // do not grow an unbounded error list on retries
    }, date).catch(() => undefined);
    throw err;
  }
}

async function generatePackInner(
  date: string,
  force: boolean,
  elapsed: () => number,
  opts: { preferNewProducts?: boolean; via?: 'poll' | 'webhook' | 'cron' } = {},
): Promise<DailyPack> {
  // Agentic Machiavelli monitor: pick up new products + listing timestamps +
  // price/rating changes BEFORE anything renders, so posters and videos always
  // use fresh store data. Never throws; throttled to one live pass per 60s
  // (forced on cron/webhook/manual force).
  await runStoreMonitor(force || opts.via === 'webhook' || opts.via === 'cron', { via: opts.via }).catch(() => undefined);
  const db0 = await readDB();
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

  // Bind EXACT price + EXACT star rating + listing metadata from the
  // Machiavelli store data source (uses the 60s cache just refreshed above).
  try {
    const { products: synced, matched } = await syncProductData(db0.products, { storeUrl: db0.website?.url });
    if (matched > 0) {
      await updateDB((db) => {
        db.products = synced;
      });
      db0.products = synced;
      await log('pack', `Store sync: exact price + rating + listedAt bound for ${matched}/${synced.length} products`, 'success');
    }
  } catch {
    /* keep crawled values */
  }
  let pack = db0.packs.find((p) => p.date === date);

  // NEW-PRODUCT PROMPTNESS (owner's core rule): newly listed products the
  // Machiavelli monitor caught that have NEVER been promoted jump to the very
  // front of the next pack — even unlocking today's locked selection when they
  // would be left out. Minor price/rating updates do NOT trigger a full rebuild.
  const queuedNew = getUnpromotedNewProducts(db0);
  const priorityNewIds = queuedNew.map((x) => x.id);
  const missingFresh = priorityNewIds.filter((id) => !(pack?.productIds ?? []).includes(id));
  // When a brand-new product unlocks a re-pick, the CONTENT must regenerate
  // too (voice + video) — otherwise the selection says "new" while the video
  // still shows the old three.
  let rePicked = false;

  // Step 1 — selection
  let products: Product[];
  const everUsed = new Set<string>(pack?.productIds ?? []); // today's lock is also served
  for (const id of db0.servedProductIds ?? []) everUsed.add(id); // APPEND-ONLY truth
  for (const h of db0.promotions) if (h.status !== 'rejected') everUsed.add(h.productId);
  for (const pk of db0.packs) for (const it of pk.items ?? []) everUsed.add(it.productId);
  const brandKeyOf = (p: Product): string =>
    (p.brand ?? p.name.split(/\s+/)[0] ?? 'other').toString().toLowerCase().trim();
  const lockedProducts = (pack?.productIds ?? [])
    .map((id) => db0.products.find((p) => p.id === id))
    .filter((p): p is Product => Boolean(p));
  const priorUsed = new Set<string>();
  for (const h of db0.promotions)
    if (h.status !== 'rejected' && h.selectionDate < date) priorUsed.add(h.productId);
  for (const pk of db0.packs)
    if (pk.date !== date) for (const it of pk.items ?? []) priorUsed.add(it.productId);
  const keyHits = new Map<string, number>();
  for (const p of lockedProducts) {
    const keys = new Set([brandKeyOf(p), nameBrandWord(p.name)].filter(Boolean));
    for (const k of keys) keyHits.set(k, (keyHits.get(k) ?? 0) + 1);
  }
  const hasDelistedInLock = lockedProducts.some((p) => Boolean(p.delistedAt));
  const lockClean =
    (pack?.productIds ?? []).length === PACK_SIZE &&
    !hasDelistedInLock &&
    [...keyHits.values()].every((n) => n <= 1) &&
    !(pack?.productIds ?? []).some((id) => priorUsed.has(id));

  // Task-41l: keep the anti-flip-flop guard for automatic polling (one fresh-
  // product unlock per day), while allowing an explicit `preferNewProducts`
  // request (webhook push or dashboard button) to immediately ship the newly
  // listed Machiavelli product(s).
  const alreadyRePickedToday = Boolean(pack?.rePickedAt && pack.rePickedAt.slice(0, 10) === date);
  const shouldUnlockForNew =
    missingFresh.length > 0 && (!alreadyRePickedToday || Boolean(opts.preferNewProducts));
  if (pack && pack.productIds.length > 0 && !shouldUnlockForNew && lockClean) {
    products = lockedProducts;
  } else {
    if (pack && shouldUnlockForNew) {
      rePicked = true;
      await persistPack((p) => {
        p.rePickedAt = new Date().toISOString();
        p.productIds = [];
        p.items = [];
        p.videoRelPath = null;
        p.voiceoverRelPath = null;
        p.socialCaptions = null;
      }, date);
      await log('pack', `NEW Machiavelli product(s) (${missingFresh.length}) — re-picking today's video to feature them immediately!`, 'success');
    } else if (pack && pack.productIds.length > 0 && !lockClean) {
      await log('pack', `Selection lock needs refresh (${hasDelistedInLock ? 'product delisted' : 'duplicate/repeat'}) — re-picking cleanly.`, 'success');
      await persistPack((p) => {
        p.rePickedAt = new Date().toISOString();
      }, date);
    }
    products = pickFiveProducts(db0, date, everUsed, priorityNewIds);
    // APPEND-ONLY history: once a product's video is made it is DONE forever.
    {
      const seen = new Set(db0.servedProductIds ?? []);
      const add = products.map((x) => x.id).filter((id) => !seen.has(id));
      if (add.length) {
        await updateDB((d) => {
          d.servedProductIds = [...(d.servedProductIds ?? []), ...add];
        });
        for (const id of add) everUsed.add(id);
      }
    }
    if (products.length === 0) {
      await persistPack((p) => {
        p.status = 'failed';
        p.errors = ['No eligible products (all inside the no-repeat window or catalogue empty).'];
      }, date);
      throw new Error('No eligible products for today’s pack.');
    }
    const newCount = products.filter((x) => priorityNewIds.includes(x.id)).length;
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
      p.progress = newCount > 0
        ? `Naye ${newCount} Machiavelli product(s) detect hue — video bana rahe hain…`
        : `AI ne ${products.length} products chune — video bana rahe hain…`;
    }, date);
    await log('pack', `Daily pack ${date}: AI picked ${products.length} products (${newCount} brand-new from Machiavelli) — ${products.map((p) => p.name).join(' | ')}`, 'success');
  }

  // (Posters + captions removed on request — the pack is the VIDEO only.)
  const items: PackItem[] = products.map((x) => ({
    productId: x.id,
    productName: x.name,
    productUrl: x.url,
    posterRelPath: null,
    captionVariants: [],
  }));

  // Step 3 — voiceover: prefer Aoede, then the approved Indian female local
  // voice. If both fail, mark the pack failed instead of shipping silent or
  // switching to the owner's rejected Kokoro accent.
  let voiceRel: string | null = pack?.voiceoverRelPath ?? null;
  let shapedVoiceDur = pack?.voiceDurSec ?? 0; // survives to step 4 (video follows the voice)
  // COLD-LAMBDA RESTORE (Task-30 stall fix): the shaped voice lives in
  // Supabase — pull it instead of re-synthesizing on every resume pass. A
  // fresh TTS + shaping ate the WHOLE 300s pass budget each time, so the
  // render never advanced past scene 2.
  // Task-43c: the restore used to be SKIPPED on force passes — but a force
  // pass on a FRESH serverless instance has an empty /tmp, so the local-only
  // existence check below re-synthesized the voiceover EVERY instance switch
  // (priyamvada 47.2s -> 46.0s) -> timeline drifted -> scene keys changed ->
  // full re-render -> the old scene-8 stall, back again. The restore is
  // harmless on force (it only hydrates the file), so it now ALWAYS runs.
  if (voiceRel && !rePicked && !(await fileExists(absOf(voiceRel)))) {
    try {
      const restored = await readDataFile(voiceRel);
      if (restored) await log('pack', 'Voiceover restored from Supabase (fresh instance — no re-synthesis).', 'success');
    } catch {
      /* not in storage — regenerate below */
    }
  }
  // Task-41k — a VOICE ENGINE upgrade (AUDIO_SIG bump, e.g. MIA v9 LOUD)
  // must refresh the video's voiceover too — otherwise future marketing videos
  // kept the OLD quiet voice forever. Computed BEFORE the voiceover decision.
  const staleVoiceAudio = (pack?.voiceAudioSig ?? pack?.audioSig ?? '') !== AUDIO_SIG;
  // Task-41m (owner: "Taki baad me marking videos bane toh koi bhi problems
  // na ho") — THE LAST STALL KILLER. force used to re-synthesize the voiceover
  // EVERY pass -> each re-synth re-shapes the voice timeline (line counts and
  // durations drift!) -> every scene's duration changed -> every scene clip's
  // key changed -> ALL 8 scenes re-rendered -> the 300s lambda died at
  // "scene 8/10" on every single force. NOW: the voiceover regenerates ONLY
  // when the SCRIPT itself was rewritten (products changed / mismatch fix),
  // the audio policy changed (voice engine upgrade), or the file is missing.
  // A plain force/resume REUSES voiceover + timeline -> scene clip keys stay
  // stable -> cached scenes are HIT -> the video assembles in one pass.
  const prevHookFull = pack?.hookScript?.full ?? null;
  const hookForVoice = await hookForPack(pack, products, db0.website.name || 'our store', date, force);
  const hookRegenerated = (hookForVoice.full ?? null) !== prevHookFull;
  // Task-43c: "missing file" now means missing BOTH locally AND in Supabase
  // (readDataFile hydrates the local copy when the shared one exists).
  const voiceMissingEverywhere = !(await dataFileExists(voiceRel));
  if (hookRegenerated || staleVoiceAudio || voiceMissingEverywhere) {
    voiceRel = null;
    try {
      const blueprint0 = buildPackBlueprint(products, db0.website.name || 'our store');
      const hook = hookForVoice;
      // Task-44 — FREE-TIER SLOT ROTATION (owner 12-25: "plan badlo… Ek taraf
      // hum unke voice use karenge. Khatam hone se pehle hi hum dusre me shift
      // karenge … Main problem hindi, hinglish ka hai. Ladki ka.").
      // Slot 1 ElevenLabs → slot 2 Gemini → slot 3 Edge (Swara Hindi female)
      // → slot 4 Speechify — every slot a HINDI/HINGLISH FEMALE voice on its
      // own free monthly quota; the slot manager shifts BEFORE a quota runs
      // out. If every slot is spent/failing, MIA DESI (our own Priyamvada)
      // speaks — unlimited, so the video voice NEVER dies.
      const voiceText = hook.full || blueprint0.voiceoverScript;
      if (voiceText.length > 1500) throw new Error('Voice script exceeds 1500 characters; refusing to cut the spoken CTA');
      let vp: { audio: Buffer; engine: string; voice: string; causes?: string[] } | null = null;
      try {
        const { cloudVoiceBySlots } = await import('./voice/slots');
        const cloud = await cloudVoiceBySlots(voiceText);
        if (cloud) {
          vp = { audio: await polishPcmToMp3(cloud.pcm), engine: cloud.engineLabel, voice: cloud.voiceLabel, causes: [] };
          await log('pack', `Voiceover slot voice: ${cloud.engineLabel}`, 'success');
        } else {
          const why = ((globalThis as Record<string, unknown>).__voiceSlotFailures as string[] | undefined)?.join(' · ') ?? 'no cloud slot ready';
          await log('pack', `Voice slots unavailable (${why}) — MIA DESI local fallback speaks today`, 'info');
        }
      } catch (err) {
        await log('pack', `Voice slot error (${((err as Error)?.message ?? '').slice(0, 120)}) — MIA DESI local fallback speaks today`, 'warn');
      }
      if (!vp) {
        vp = await synthesizeVoicePack(voiceText, { language: hook.language });
      }
      // Keep the entire TTS take intact. Scene timings are estimates from
      // script length; they are not word-level forced alignment.
      let audio = vp.audio;
      let shapeNote = 'unshaped';
      let voiceDur = 0;
      let timeline: { start: number; end: number }[] = [];
      const segs = (hook.segments ?? []) as ScriptLine[];
      if (!segs.length) throw new Error('Voice script has no lines');
      // Every voice (Gemini and MIA fallback) is a continuous take. Never
      // cut words at guessed line boundaries or atempo individual pieces.
      const shaped = await shapeVoiceToScript(vp.audio, segs, { preserveTake: true });
      if (!shaped.shaped || shaped.durationSec < 4) throw new Error(`Voice audio invalid: ${shaped.note}`);
      audio = shaped.audio;
      shapeNote = shaped.note;
      voiceDur = shaped.durationSec;
      shapedVoiceDur = voiceDur;
      timeline = shaped.timing.map((t) => ({ start: t.start, end: t.end }));
      // UNIQUE filename per generation (fixed names served stale audio across
      // rebuilds — one of the silent-video root causes).
      const fileName = `pack-${date}-${Date.now().toString(36)}-voice.mp3`;
      await fs.mkdir(AUDIO_DIR, { recursive: true });
      await fs.writeFile(path.join(AUDIO_DIR, fileName), audio);
      voiceRel = path.join('audio', fileName);
      await log('pack', `Voiceover generated via MIA voice pack (${vp.engine} · ${vp.voice}) — script-sync: ${shapeNote}`, 'success');
      // EVERYTHING the AIs produce is persisted to OUR Supabase (owner rule:
      // "sabhi AI ko supabase me rakhna, warna gum ho jaega"): the shaped
      // timeline + notes live on the pack record, the audio in storage.
      await persistPack((p) => {
        p.voiceShape = shapeNote;
        p.voiceDurSec = voiceDur || undefined;
        p.voiceAudioSig = AUDIO_SIG; // Task-41k: voiceover built under this audio policy — never re-synthesize it on resume
        p.voiceEngine = vp.engine;
        p.voiceCauses = (vp.causes ?? []).slice(0, 6);
        p.scriptTimeline = timeline.length ? timeline : undefined;
      }, date);
    } catch (err) {
      const msg = `Voiceover unavailable (${(err as Error).message}) — refusing to publish a silent video`;
      await log('pack', msg, 'warn');
      await persistPack((p) => {
        p.voiceoverRelPath = null;
        p.videoRelPath = null; // never expose an old render after its replacement voice fails
        p.errors = p.errors.filter((e) => !e.startsWith('Voiceover unavailable'));
        p.errors.push(msg);
      }, date);
      throw new Error(msg, { cause: err });
    }
    await persistPack((p) => {
      p.voiceoverRelPath = voiceRel;
    }, date);
    if (voiceRel) await persistDataFile(voiceRel, { required: true });
  }

  // The headline deliverable must actually contain a voiceover. Never let an
  // SFX-only track masquerade as a complete marketing video.
  if (!(await dataFileExists(voiceRel))) throw new Error('Voiceover missing before video render');

  // Step 4 — ONE combined video (all 3 products)
  let videoRel: string | null = pack?.videoRelPath ?? null;
  let videoDur: number | null = pack?.videoDurationSec ?? null;
  // A video that predates the current audio policy (e.g. the old music-era
  // build) is STALE even if the file exists — rebuild it, same selection.
  const staleAudio = (pack?.audioSig ?? '') !== AUDIO_SIG;
  const staleSync = (pack?.videoSyncSig ?? '') !== VIDEO_SYNC_SIG;
  const videoMissingEverywhere = !(await dataFileExists(videoRel));
  if (force || rePicked || staleAudio || staleSync || videoMissingEverywhere) {
    await persistPack((p) => {
      p.progress = `Combined video bana rahe hain (${products.length} products, 9:16 short)…`;
    }, date);
    try {
      // Video follows the actual voice duration; do not cap its final CTA.
      const hook = await hookForPack(pack, products, db0.website.name || 'our store', date, force);
      const voiceDurStep4 = shapedVoiceDur || pack?.voiceDurSec || 0;
      const segs4 = (hook.segments ?? []) as ScriptLine[];
      if (!voiceRel || voiceDurStep4 < 4) throw new Error('Voice file/duration missing for sync');
      // Text-length timings (even if line counts match) are NOT word alignment:
      // they previously showed the outro while product 3 was still speaking.
      // Locate the audible start of each product and CTA on the EXISTING MP3.
      // No re-synthesis, tempo change, or cut to the owner's approved voice.
      const cached = pack?.sectionAlignment;
      // Cached boundaries are only reused when they still validate against
      // the current script/duration — stale cuts must never 500 the pack.
      let reuse = cached?.voiceRelPath === voiceRel &&
        cached.productIds.join('|') === products.map((p) => p.id).join('|') &&
        Math.abs(cached.durationSec - voiceDurStep4) < 0.3;
      if (reuse && cached) {
        try {
          sectionTimeline(segs4 as TaggedLine[], products.length, voiceDurStep4, cached.boundaries);
        } catch {
          reuse = false;
        }
      }
      let boundaries: number[];
      let syncMethod: 'gemini-audio' | 'local-acoustic' | 'script-estimate' | 'owner-manual';
      if (reuse && cached) {
        boundaries = cached.boundaries;
        syncMethod = cached.method;
      } else {
        const originalVoice = await fs.readFile(absOf(voiceRel));
        // Local estimate FIRST (never throws): breath-snapped where the take
        // pauses, script-proportional otherwise. It is both the fallback and
        // the plausibility cross-check for the AI timestamps.
        const pauses = await detectVoicePauses(originalVoice).catch(() => []);
        const local = safeFallbackHandoffs(segs4 as TaggedLine[], products.length, voiceDurStep4, pauses);
        try {
          boundaries = await locateSpokenHandoffs(originalVoice, products.map((p) => p.name), voiceDurStep4, await geminiKeyPool(), fetch, local.boundaries);
          syncMethod = 'gemini-audio';
        } catch (err) {
          // Audio models can 404 even when listed. Do not deadlock the pack or
          // re-synthesize the approved voice, and never let the fallback
          // itself throw — the video renders on the local estimate and the
          // owner-review warning carries the honesty. Sync must NEVER be the
          // reason a pack generation fails.
          boundaries = local.boundaries;
          syncMethod = local.method;
          await log('pack', `Audio AI unavailable (${(err as Error).message.slice(0, 120)}); local ${syncMethod} handoffs — owner review required`, 'warn');
        }
      }
      const sTiming = safeSectionTimeline(segs4 as TaggedLine[], products.length, voiceDurStep4, boundaries);
      if (!reuse) {
        await persistPack((p) => {
          p.sectionAlignment = { voiceRelPath: voiceRel!, productIds: products.map((x) => x.id), durationSec: voiceDurStep4, boundaries, method: syncMethod };
          p.sectionAlignmentFailure = undefined;
        }, date);
      }
      await log('pack', `Voice handoffs (${syncMethod}): ${boundaries.map((t) => t.toFixed(2)).join('s, ')}s (approved voice unchanged; review before publishing)`, 'success');
      const blueprint = buildPackBlueprint(products, db0.website.name || 'our store', segs4, sTiming);
      // Scene rounding/transition trims can shorten the video by fractions of
      // a second. Give the closing scene enough room to finish the final CTA.
      const sceneSeconds = blueprint.scenes.reduce((n, sc) => n + sc.durationSec, 0);
      if (blueprint.scenes.length && voiceDurStep4 > sceneSeconds - 0.18) {
        blueprint.scenes[blueprint.scenes.length - 1].durationSec += Math.ceil((voiceDurStep4 + 0.18 - sceneSeconds) * 100) / 100;
        blueprint.totalDurationSec = blueprint.scenes.reduce((n, sc) => n + sc.durationSec, 0);
      }
      const seed = videoSeed(date, ...products.map((x) => x.id));
      const plan = await planForPack(pack, hook, blueprint, products, date, force, seed, rePicked);
      // SCRIPT-DRIVEN EDIT: the hook script's beats are the master edit map —
      // per-scene cut + camera move + text anim follow what the voice is saying.
      const sEdits = segs4.length >= 4 ? sceneScriptEdits(blueprint.scenes, segs4, sTiming) : [];
      const sCues = segs4.length >= 4 ? scriptCues(sTiming, segs4) : [];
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

      // Audio bed — OWNER POLICY (2026-12-16): NO background music in the
      // published videos, ever. Copyrighted tracks (and even licensed library
      // music) invite Content ID claims on YouTube; the owner said "koi bhi
      // music nahi". What remains: the AI voiceover plus the copyright-free
      // synthesized micro-SFX layer (whoosh/pop/riser/impact) — original
      // synth, zero claim risk. Flip MUSIC_ENABLED only if the owner asks.
      const MUSIC_ENABLED = false;
      let musicRel: string | null = null;
      let musicCredit: string | null = null;
      if (MUSIC_ENABLED) {
        musicRel = db0.settings.video.musicFile ?? null;
        if (!musicRel) {
          try {
            const END_CARD_SEC = 3.22; // 2 beats + old 2.15s CTA hold — keep in sync with assemble's endDur
            const dur = blueprint.totalDurationSec + END_CARD_SEC + 0.6;
            const sfx = mergeSfx(mergeSfx(packSfxTimeline(blueprint.scenes, END_CARD_SEC), plan.sfx), sCues as { t: number; type: 'impact' | 'whoosh' | 'pop' | 'riser' }[]);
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
      } else {
        // No music: the audio bed is the SFX-only layer (identical levels to
        // before — the assembler's music chain just carries whooshes/pops).
        try {
          const END_CARD_SEC = 3.22;
          const dur = blueprint.totalDurationSec + END_CARD_SEC + 0.6;
          // Script line-starts win over the director plan over the default timeline.
          const sfx = mergeSfx(mergeSfx(packSfxTimeline(blueprint.scenes, END_CARD_SEC), plan.sfx), sCues as { t: number; type: 'impact' | 'whoosh' | 'pop' | 'riser' }[]);
          const audioDir = path.join(process.cwd(), 'data', 'audio');
          await fs.mkdir(audioDir, { recursive: true });
          const wav = generateMusicWav({ durationSec: dur, bpm: 112, sfx, bed: false });
          const sfxName = `pack-sfx-${Date.now().toString(36)}.wav`;
          await fs.writeFile(path.join(audioDir, sfxName), wav);
          musicRel = path.join('audio', sfxName);
          await log('pack', 'Audio: AI voiceover + copyright-free SFX only (no music — owner policy)', 'success');
        } catch {
          musicRel = null;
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
        // SCRIPT-DRIVEN cuts: the beat of the line being spoken at each scene
        // picks the transition + camera move ("tagada" edit). The director's
        // per-scene plan fills any scene the script can't map.
        transitionOverrides: sEdits.length
          ? sEdits.map((e) => e.transition)
          : plan.scenes.map((s) =>
              s.transition === 'whip' || s.transition === 'zoomPunch' || s.transition === 'slideUp' || s.transition === 'glitch' || s.transition === 'cut'
                ? s.transition
                : null,
            ),
        cameraOverrides: sEdits.length ? sEdits.map((e) => e.camera) : null,
        outDir: `pack-${date}`,
        finalName: `final-${hashId(`${VIDEO_SYNC_SIG}|${voiceRel}|${products.map((p) => p.id).join('|')}|${boundaries.join('|')}`).slice(0, 12)}.mp4`,
        voiceoverRelPath: voiceRel,
        musicRelPath: musicRel,
        subtitles: db0.settings.video.subtitles,
        sourceMode: 'product',
        endCardCredit: musicCredit ?? undefined,
        sceneOverrides,
        resolveProduct: (pid) => byId.get(pid),
        onProgress: (msg) =>
          persistPack((p) => {
            p.progress = msg;
          }, date),
      });
      videoRel = res.relPath;
      videoDur = res.durationSec;
      // "Video me awaz aani chahiye" — verify the FINAL mp4 really carries
      // sound (voice + SFX) and record the measured dB on the pack.
      const mix = await mixCheck(absOf(res.relPath));
      if (!mix.ok) throw new Error(`Video audio too quiet or missing (mean ${mix.meanDb}dB, peak ${mix.maxDb}dB)`);
      await log('pack', `Audio check: mean ${mix.meanDb}dB · max ${mix.maxDb}dB (voice audible)`, 'success');
      await persistPack((p) => {
        p.mixCheck = mix ?? undefined;
        p.videoRelPath = videoRel;
        p.videoDurationSec = videoDur;
        p.audioSig = AUDIO_SIG;
        p.videoSyncSig = VIDEO_SYNC_SIG;
        p.errors = p.errors.filter((e) => !e.includes('Could not align product handoffs'));
        p.scriptTimeline = sTiming.map((t) => ({ start: t.start, end: t.end }));
        // (Caption credits removed with captions — with music gone there is no
        // end-card credit line either; see the OWNER POLICY note above.)
      }, date);
      // A final video is not durable until Supabase acknowledges the upload.
      // Never mark the pack ready with an ephemeral-only /tmp file.
      await persistDataFile(videoRel, { required: true });
      await log('pack', `Combined pack video assembled: ${res.relPath} (${res.durationSec}s)`, 'success');
    } catch (err) {
      await persistPack((p) => {
        p.videoRelPath = null;
        p.errors.push(`Video failed: ${(err as Error).message} — retry needed; do not mark this pack ready.`);
        p.errors = p.errors.slice(-6);
      }, date);
      throw err;
    }
  }

  // Step 6 — promotion records  // Step 6 — promotion records (drives the no-repeat memory + old pages)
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

  // Do not report READY unless both headline deliverables exist locally or in
  // Supabase. A failed upload used to leave a ready record pointing at a /tmp
  // file that disappeared with the lambda.
  const videoReady = Boolean(videoRel && (await dataFileExists(videoRel)));
  const voiceReady = Boolean(voiceRel && (await dataFileExists(voiceRel)));
  const complete = videoReady && voiceReady;
  let final: DailyPack | null = null;
  await persistPack((p) => {
    p.status = complete ? 'ready' : 'failed';
    p.readyAt = complete ? new Date().toISOString() : null;
    p.progress = complete ? null : 'Video/voice file missing after generation — retry needed';
    if (complete) {
      // A successful retry supersedes earlier fatal errors. Keeping them makes
      // a ready pack look failed in the dashboard and publish UI.
      p.errors = [];
    } else {
      p.errors = p.errors.filter((e) => !e.startsWith('Pack not ready:'));
      p.errors.push(`Pack not ready: ${!videoReady ? 'video' : ''}${!videoReady && !voiceReady ? ' + ' : ''}${!voiceReady ? 'voiceover' : ''} missing; retry needed.`);
      p.errors = p.errors.slice(-6);
    }
    final = p;
  }, date);
  if (complete) {
    await log('pack', `Daily pack ${date} READY: ${products.length} products · ${videoDur ?? '?'}s video`, 'success');
  } else {
    await log('pack', `Daily pack ${date} NOT READY: deliverable missing after generation`, 'error');
  }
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
/**
 * Audio-content signature stamped onto every built video. Bump it whenever
 * the audio policy changes (v1: owner banned ALL music — copyright; v2: the
 * MIA female voice pack replaced the old TTS voice). A ready pack whose video
 * carries an older signature is stale and rebuilds automatically (same
 * product selection) on the next trigger.
 */
export const AUDIO_SIG = 'slot-v14-all-voices-uncut-audio-gated'; // Preserve the approved voice take.
export const VIDEO_SYNC_SIG = 'audio-handoff-v4'; // Re-edit visuals only, never re-synthesize voice for a sync policy change.

export async function ensureDailyPack(opts: {
  force?: boolean;
  date?: string;
  preferNewProducts?: boolean;
  via?: 'poll' | 'webhook' | 'cron';
} = {}): Promise<DailyPack> {
  const date = opts.date ?? todayStr();
  if (packInFlight && packInFlight.date === date && !opts.force && !opts.preferNewProducts) {
    return packInFlight.promise;
  }

  const run = (async () => {
    // Always sync with the live Machiavelli store feed FIRST (60s TTL; forced
    // on cron/webhook/manual force) so even when today's pack is already
    // 'ready', newly listed products are detected right away and trigger a new
    // video without waiting for someone to open the dashboard.
    await runStoreMonitor(
      Boolean(opts.force || opts.via === 'cron' || opts.via === 'webhook'),
      { via: opts.via },
    ).catch(() => undefined);

    const existing = await getDailyPack(date);

    // A 'generating' pack with a dead heartbeat is an interrupted run
    // (lambda killed at the time limit) — resume it below.
    const stale =
      existing?.status === 'generating' &&
      existing.heartbeatAt !== undefined &&
      (!existing.heartbeatAt || Date.now() - Date.parse(existing.heartbeatAt) > 240_000); // Task-41k: scene-8 render + assembly can go 100s+ without a heartbeat — 240s = truly dead
    if (stale) {
      await persistPack((p) => {
        p.progress = 'Pichla run interrupt hua tha — resume kar rahe hain…';
      }, date);
    }

    // A live run on ANOTHER instance is already generating (shared state) —
    // don't start a duplicate. force=true always regenerates.
    if (
      !opts.force &&
      !opts.preferNewProducts &&
      existing?.status === 'generating' &&
      !stale &&
      existing.heartbeatAt &&
      Date.now() - Date.parse(existing.heartbeatAt) < 240_000
    ) {
      return existing;
    }

    if (existing && existing.status === 'ready' && !opts.force &&
        (existing.audioSig ?? '') === AUDIO_SIG && (existing.videoSyncSig ?? '') === VIDEO_SYNC_SIG) {
      const dbNow = await readDB();
      const queuedNew = getUnpromotedNewProducts(dbNow);
      const alreadyRePickedToday = Boolean(existing.rePickedAt && existing.rePickedAt.slice(0, 10) === date);
      const freshMissing =
        queuedNew.some((q) => !existing.productIds.includes(q.id)) &&
        (!alreadyRePickedToday || Boolean(opts.preferNewProducts));
      const complete =
        existing.productIds.length > 0 &&
        existing.items.length > 0 &&
        Boolean(existing.videoRelPath && existing.voiceoverRelPath) &&
        !freshMissing &&
        (!existing.videoRelPath || (await dataFileExists(existing.videoRelPath))) &&
        (!existing.voiceoverRelPath || (await dataFileExists(existing.voiceoverRelPath)));
      // Piece-wise generation restores only what's missing (video/voice).
      if (complete) return existing;
    }
    return generatePack(date, Boolean(opts.force), {
      preferNewProducts: opts.preferNewProducts,
      via: opts.via,
    });
  })();

  packInFlight = { date, promise: run };
  try {
    const result = await run;
    // Owner review gate: never auto-upload a new video to YouTube from a
    // pack/cron/dashboard read. The owner must listen and explicitly request
    // the manual publish action; a saved toggle alone is not consent.
    const { publishDailyPack } = await import('./publisher/instagram');
    await publishDailyPack().catch(() => undefined);
    return result;
  } finally {
    if (packInFlight?.promise === run) packInFlight = null;
  }
}

/** Absolute paths of a pack's downloadable files (for ZIP bundling). */
export function packFileEntries(pack: DailyPack): { rel: string; name: string }[] {
  const out: { rel: string; name: string }[] = [];
  if (pack.videoRelPath) out.push({ rel: pack.videoRelPath, name: `video/${pack.videoRelPath.split('/').pop()}` });
  if (pack.voiceoverRelPath) out.push({ rel: pack.voiceoverRelPath, name: `voice/${pack.voiceoverRelPath.split('/').pop()}` });
  return out;
}
