import { ensureDailyPack } from '@/lib/dailyPack';
import { runStoreMonitor } from '@/lib/monitor';
import { publishDailyPackToYoutube } from '@/lib/publisher/youtube';
import { updateDB, log } from '@/lib/store';
import { pruneStorage } from '@/lib/storage';
import { ok, fail } from '@/lib/api';
import { after } from 'next/server';
import { resolveRuntimeSecret } from '@/lib/secretStore';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GET /api/cron/daily — the "one video every day" automation endpoint.
 * Secured like standard Vercel Cron: the scheduler sends
 * `Authorization: Bearer ${CRON_SECRET}`. The same endpoint works with any
 * cron service via `?secret=<AUTOMATION_SECRET>`.
 * Runs the complete multi-agent workflow and auto-publishes ready Shorts to YouTube.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const cronSecret = await resolveRuntimeSecret('CRON_SECRET');
  const automationSecret = await resolveRuntimeSecret('AUTOMATION_SECRET');
  const bearer = req.headers.get('authorization');
  const querySecret = url.searchParams.get('secret');

  const authorized =
    (cronSecret && bearer === `Bearer ${cronSecret}`) ||
    (automationSecret && querySecret === automationSecret) ||
    (!cronSecret && !automationSecret && process.env.NODE_ENV === 'development');

  if (!authorized) {
    await log('cron', 'Unauthorized daily-cron attempt', 'warn');
    return fail('Unauthorized — save CRON_SECRET/AUTOMATION_SECRET in Settings → Connections or pass the configured secret.', 401);
  }

  try {
    // The fully-automatic daily pack: AI picks products, assembles ONE
    // combined video with voiceover, and auto-publishes ready Shorts to
    // connected YouTube channels (idempotent per day + channel).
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
        // Auto-publish ready YouTube Shorts (idempotent per date + channel;
        // respects YOUTUBE_AUTO_PUBLISH=false kill-switch and DB toggle).
        if (pack.status === 'ready') {
          try {
            const yt = await publishDailyPackToYoutube();
            if (yt.skipped) {
              await log('cron', `YouTube auto-publish skipped: ${yt.skipped}`, 'info');
            } else {
              const okCount = yt.results.filter((r) => r.status === 'ok').length;
              const summary = yt.results.map((r) => `${r.channel}:${r.status}${r.videoId ? `(${r.videoId})` : ''}`).join(', ') || 'already published';
              await log('cron', `YouTube auto-publish: ${okCount}/${yt.results.length} uploaded (${summary})`, okCount === yt.results.length ? 'success' : 'warn');
            }
          } catch (ytErr) {
            await log('cron', `YouTube auto-publish error: ${ytErr instanceof Error ? ytErr.message : String(ytErr)}`, 'warn');
          }
        }
        // Housekeeping: drop artifacts older than 2 days + clear dead legacy
        // posters/exports folders to keep free-tier storage comfortably low.
        const pruned = await pruneStorage(2).catch(() => 0);
        if (pruned > 0) await log('cron', `Storage prune: ${pruned} old/unused artifacts removed`, 'success');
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
