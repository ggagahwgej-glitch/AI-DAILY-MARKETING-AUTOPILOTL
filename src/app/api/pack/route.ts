import { NextRequest, after } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { sectionTimeline, type TaggedLine } from '@/lib/video/sectionSync';
import { readDB, updateDB } from '@/lib/store';
import { ensureDailyPack, getDailyPack, PACK_SIZE } from '@/lib/dailyPack';
import { getUnpromotedNewProducts, isProductFreshNew } from '@/lib/monitor';
import { generateSocialCaptions } from '@/lib/publisher/captions';
import { ok, fail } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GET /api/pack — today's automatic content pack state (no generation).
 * GET /api/pack?captions=1 — the video's Facebook + Instagram captions and
 *   #hashtags (Task-42: replaces the removed Download ZIP — "haar baar video
 *   ke hisab se Acha captions, #Hastag lekh dega ek Facebook ke liye dusra
 *   Instagram ke liye"). Generated once (AI → template fallback), saved in the
 *   pack record → Supabase. &regen=1 rewrites them fresh.
 * POST /api/pack { action: 'ensure' | 'regenerate' } — generate whatever is
 * missing (or everything again). The pack generates itself on the daily cron
 * AND on page load when serverless storage lost the files.
 */
export async function GET(req: NextRequest) {
  const db = await readDB();
  const pack = await getDailyPack();
  const sp = new URL(req.url).searchParams;

  // ?ensure=1 — kick generation into the BACKGROUND and return immediately.
  // `after()` keeps the function alive AFTER the response is sent, so the
  // pipeline completes even if the tab closes or the client disconnects —
  // this is what makes the pack ready when the user comes back. (?force=1
  // regenerates everything; it also implies ensure so a bare ?force=1 can
  // never be a silent no-op.)
  if (sp.get('ensure') === '1' || sp.get('force') === '1') {
    const force = sp.get('force') === '1';
    after(() => ensureDailyPack({ force }));
    return ok({ started: true, force, pack: pack ?? null, packSize: PACK_SIZE, ready: pack?.status === 'ready' });
  }

  // ?captions=1 — the daily video's Facebook + Instagram captions (Task-42).
  // Saved inside the pack record → persisted to Supabase, so they are written
  // once and survive every redeploy. regen=1 rewrites them fresh.
  if (sp.get('captions') === '1') {
    let cur = pack;
    if (!cur) return fail('No pack yet — open the Daily Pack page once to generate it.', 404);
    const regen = sp.get('regen') === '1';
    if (!cur.socialCaptions || regen) {
      const prices = new Map<string, string>();
      const productMeta = new Map<string, { listedAt?: string | null; isNew?: boolean }>();
      for (const prod of db.products) {
        if (prod.price?.value) prices.set(prod.id, prod.price.value);
        productMeta.set(prod.id, { listedAt: prod.listedAt ?? prod.firstDetectedAt ?? null, isNew: isProductFreshNew(prod) });
      }
      const siteUrl = db.website.ctaUrl || db.website.url;
      const social = await generateSocialCaptions(cur, prices, siteUrl, productMeta);
      const date = cur.date;
      await updateDB((d) => {
        const p = d.packs.find((x) => x.date === date);
        if (p) p.socialCaptions = social;
        return undefined;
      });
      cur = { ...cur, socialCaptions: social };
      // (the pack record — including the new socialCaptions — was persisted
      // by updateDB above, which mirrors db.json into Supabase storage.)
    }
    return ok({ socialCaptions: cur.socialCaptions ?? null, date: cur.date });
  }

  return ok({
    pack: pack ?? null,
    packSize: PACK_SIZE,
    ready: pack?.status === 'ready',
    newProductsQueue: getUnpromotedNewProducts(db),
  });
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { action?: string; boundaries?: number[] };
    if (body.action === 'set-sync') {
      // This page can be public: only someone holding a privately configured
      // review token may change the voice/video cut points. Never store it in
      // the browser, database, URL, or logs.
      const expected = process.env.PACK_REVIEW_TOKEN || process.env.CRON_SECRET || '';
      const supplied = req.headers.get('x-pack-review-token') || '';
      if (expected.length < 16) return fail('Set PACK_REVIEW_TOKEN (16+ characters) privately in Vercel first.', 503);
      const expectedBytes = Buffer.from(expected);
      const suppliedBytes = Buffer.from(supplied);
      if (suppliedBytes.length !== expectedBytes.length || !timingSafeEqual(suppliedBytes, expectedBytes)) {
        return fail('Review token invalid.', 401);
      }
      const pack = await getDailyPack();
      if (!pack?.voiceoverRelPath || !pack.voiceDurSec || !pack.hookScript?.segments) return fail('Saved voice not available for this pack.', 409);
      const cuts = body.boundaries;
      if (!Array.isArray(cuts)) return fail('Four spoken handoff times are required.');
      try {
        sectionTimeline(pack.hookScript.segments as TaggedLine[], pack.productIds.length, pack.voiceDurSec, cuts);
      } catch (err) { return fail((err as Error).message); }
      await updateDB((db) => {
        const current = db.packs.find((p) => p.date === pack.date);
        if (!current || current.voiceoverRelPath !== pack.voiceoverRelPath || current.productIds.join('|') !== pack.productIds.join('|')) {
          throw new Error('Pack changed while marking cuts; reload and listen again.');
        }
        current.sectionAlignment = {
          voiceRelPath: pack.voiceoverRelPath!, productIds: [...pack.productIds],
          durationSec: pack.voiceDurSec!, boundaries: [...cuts], method: 'owner-manual',
        };
        current.videoSyncSig = undefined;
        current.sectionAlignmentFailure = undefined;
        current.videoRelPath = null;
        current.status = 'failed'; // ensureDailyPack resumes video-only; voice signature remains untouched
        current.errors = [];
      });
      after(() => ensureDailyPack({ force: false }));
      return ok({ started: true, message: 'Spoken cuts saved. Rebuilding pictures against the SAME voice.' });
    }
    const force = body.action === 'regenerate';
    const preferNewProducts = body.action === 'make-new-video';
    // Background generation via after() — survives tab close / client
    // disconnect (the function keeps running until the pipeline finishes).
    after(() => ensureDailyPack({ force, preferNewProducts }));
    const current = await getDailyPack();
    return ok({
      started: true,
      force,
      preferNewProducts,
      message: preferNewProducts
        ? 'Naye Machiavelli products ke saath video banana shuru ho gaya.'
        : 'Generation started in the background.',
      pack: current ?? null,
    });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), 500);
  }
}
