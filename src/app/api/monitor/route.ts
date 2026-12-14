import { NextRequest } from 'next/server';
import { runStoreMonitor } from '@/lib/monitor';
import { getStoreFetchDiag } from '@/lib/providers/storeSync';
import { ok, fail } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * GET /api/monitor — Machiavelli store monitor status + recent change events.
 * Runs a monitoring pass automatically when the last one is stale (15 min),
 * or immediately with ?run=1. Feeds the dashboard's Monitor panel so the
 * owner always sees what changed on the store (new products, price moves,
 * rating changes) before posters/videos build.
 */
export async function GET(req: NextRequest) {
  try {
    const force = req.nextUrl.searchParams.get('run') === '1';
    const { monitor, events } = await runStoreMonitor(force);
    return ok({ monitor, events, diag: getStoreFetchDiag() });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
