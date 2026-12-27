import { after, type NextRequest } from 'next/server';
import { runStoreMonitor } from '@/lib/monitor';
import { ensureDailyPack } from '@/lib/dailyPack';
import { ok, fail } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * GET /api/monitor — quiet background Machiavelli store sync check.
 * Checks for newly listed products (60s TTL, or forced with ?run=1) and
 * triggers Daily Pack regeneration in the background when a new product is
 * waiting. Internal URLs and raw diagnostics stay in server logs only.
 */
export async function GET(req: NextRequest) {
  try {
    const force = req.nextUrl.searchParams.get('run') === '1';
    const { monitor, newProductsQueue } = await runStoreMonitor(force, { via: 'poll' });
    // Self-updating pack (no-op when complete; re-picks + rebuilds when a new
    // Machiavelli product is waiting). Runs after the response — never blocks.
    after(() => ensureDailyPack({ via: 'poll' }).catch(() => undefined));
    const safeMonitor = {
      lastRunAt: monitor.lastRunAt,
      lastStatus: monitor.lastStatus,
      feedCount: monitor.feedCount,
      trackedCount: monitor.trackedCount,
      added: monitor.added,
      updated: monitor.updated,
      delisted: monitor.delisted ?? 0,
    };
    return ok({
      monitor: safeMonitor,
      newProductsQueue,
    });
  } catch (err) {
    console.error('[monitor]', (err as Error).message);
    return fail('Monitor check failed', 500);
  }
}
