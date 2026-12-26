import { after, type NextRequest } from 'next/server';
import { runStoreMonitor } from '@/lib/monitor';
import { ensureDailyPack } from '@/lib/dailyPack';
import { getStoreFetchDiag } from '@/lib/providers/storeSync';
import { ok, fail } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * GET /api/monitor — Machiavelli store monitor status + recent change events.
 * Runs a monitoring pass automatically when the last one is stale (5 min),
 * or immediately with ?run=1 (the dashboard always forces a check so a
 * product added moments ago is noticed at once). Whenever this runs, today's
 * pack is also self-healed in the background: a brand-new store product
 * re-picks the selection and the video rebuilds with it — every time.
 */
export async function GET(req: NextRequest) {
  try {
    const force = req.nextUrl.searchParams.get('run') === '1';
    const { monitor, events } = await runStoreMonitor(force);
    // Self-updating pack (no-op when complete; re-picks + rebuilds when a new
    // product is waiting). Runs after the response — never blocks the ping.
    after(() => ensureDailyPack({}).catch(() => undefined));
    return ok({ monitor, events, diag: getStoreFetchDiag() });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
