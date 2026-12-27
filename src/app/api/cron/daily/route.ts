import { ensureDailyPack } from '@/lib/dailyPack';
import { runStoreMonitor } from '@/lib/monitor';
import { updateDB, log } from '@/lib/store';
import { pruneStorage } from '@/lib/storage';
import { ok, fail } from '@/lib/api';
import { after } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GET /api/cron/daily — the "one video every day" automation endpoint.
 * Secured like standard Vercel Cron: the scheduler sends
 * `Authorization: Bearer ${CRON_SECRET}`. The same endpoint works with any
 * cron service via `?secret=<AUTOMATION_SECRET>`.
 * Runs the complete multi-agent workflow (never publishes).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const cronSecret = process.env.CRON_SECRET;
  const automationSecret = process.env.AUTOMATION_SECRET;
  const bearer = req.headers.get('authorization');
  const querySecret = url.searchParams.get('secret');

  const authorized =
    (cronSecret && bearer === `Bearer ${cronSecret}`) ||
    (automationSecret && querySecret === automationSecret) ||
    (!cronSecret && !automationSecret && process.env.NODE_ENV === 'development');

  if (!authorized) {
    await log('cron', 'Unauthorized daily-cron attempt', 'warn');
    return fail('Unauthorized — set CRON_SECRET (Vercel) or pass ?secret=<AUTOMATION_SECRET>', 401);
  }

  try {
    // The fully-automatic daily 5-pack: AI picks 5 products, writes captions,
    // renders 5 posters, assembles ONE combined video with voiceover, and
    // builds the captions PDF. Idempotent — the safety cron re-run only fills
    // missing pieces. Nothing is ever auto-published.
    // Runs via after() so the pipeline completes even if the cron HTTP client
    // cuts the connection — the pack is generated in the true background.
    after(async () => {
      try {
        // Force a live Machiavelli feed check first so newly listed products
        // are caught even if nobody opened the dashboard today.
        const sync = await runStoreMonitor(true, { via: 'cron' });
        if (sync.newProductsQueue.length > 0) {
          await log(
            'cron',
            `Machiavelli new products waiting (${sync.newProductsQueue.length}): ${sync.newProductsQueue.map((p) => p.name).slice(0, 4).join(' | ')}`,
            'success',
          );
        }
        const pack = await ensureDailyPack({ via: 'cron' });
        await updateDB((db) => {
          db.settings.lastAutomationRun = new Date().toISOString();
          return undefined;
        });
        await log('cron', `Daily pack ${pack.date}: ${pack.status} (${pack.productIds.length} products, video ${pack.videoDurationSec ?? '?'}s)`, pack.status === 'ready' ? 'success' : 'warn');
        // Housekeeping: drop artifacts older than 7 days from shared storage
        // (keeps the free tier comfortably within quota).
        const pruned = await pruneStorage(7).catch(() => 0);
        if (pruned > 0) await log('cron', `Storage prune: ${pruned} old artifacts removed`, 'success');
      } catch (err) {
        await log('cron', `Daily pack cron failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    });
    return ok({ message: 'Daily pack generation started in the background (runs to completion even with no client attached).' });
  } catch (err) {
    await log('cron', `Daily pack cron failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    return fail(err instanceof Error ? err.message : String(err));
  }
}
