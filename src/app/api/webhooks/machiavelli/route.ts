import { after, type NextRequest } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { runStoreMonitor } from '@/lib/monitor';
import { ensureDailyPack } from '@/lib/dailyPack';
import { log } from '@/lib/store';
import { ok, fail } from '@/lib/api';
import { resolveRuntimeSecretAliases } from '@/lib/secretStore';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function isAuthorized(req: NextRequest): Promise<{ allowed: boolean; misconfigured: boolean }> {
  const expected = await resolveRuntimeSecretAliases(['MACHIAVELLI_WEBHOOK_SECRET', 'CRON_SECRET', 'AUTOMATION_SECRET']) ?? '';
  if (!expected) {
    // Allow unauthenticated webhook testing only in local development.
    return { allowed: process.env.NODE_ENV === 'development', misconfigured: process.env.NODE_ENV !== 'development' };
  }
  const auth = req.headers.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const headerSecret = req.headers.get('x-machiavelli-secret') || '';
  const querySecret = req.nextUrl.searchParams.get('secret') || '';
  const supplied = bearer || headerSecret || querySecret;
  if (!supplied) return { allowed: false, misconfigured: false };

  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  if (a.length !== b.length) return { allowed: false, misconfigured: false };
  return { allowed: timingSafeEqual(a, b), misconfigured: false };
}

/**
 * POST /api/webhooks/machiavelli — instant notification webhook.
 *
 * Call this from Machiavelli (Vercel deploy hook / API) or Google Sheets Apps
 * Script (`onEdit` / `onChange`) the moment a new product is listed. It forces
 * a fresh `?refresh=1` sync against Machiavelli's `/api/products`, records the
 * exact listing timestamp (`updated_at`), and if any brand-new unpromoted
 * product is waiting, immediately starts building a video featuring it in the
 * background (never auto-publishes to YouTube).
 *
 * Auth: `Authorization: Bearer <MACHIAVELLI_WEBHOOK_SECRET>` or
 * `x-machiavelli-secret: <secret>` (also accepts CRON_SECRET / AUTOMATION_SECRET).
 */
export async function POST(req: NextRequest) {
  const auth = await isAuthorized(req);
  if (auth.misconfigured) {
    return fail('Save MACHIAVELLI_WEBHOOK_SECRET in Settings → Connections first.', 503);
  }
  if (!auth.allowed) {
    await log('webhook', 'Unauthorized Machiavelli webhook attempt', 'warn');
    return fail('Unauthorized webhook request.', 401);
  }

  try {
    const sync = await runStoreMonitor(true, { via: 'webhook' });
    const hasNew =
      sync.newEvents.some((e) => e.type === 'added' || e.type === 'relisted') ||
      sync.newProductsQueue.length > 0;

    if (hasNew) {
      await log(
        'webhook',
        `Machiavelli push received: ${sync.newProductsQueue.length} new product(s) waiting — triggering video build in background.`,
        'success',
      );
      after(() =>
        ensureDailyPack({ preferNewProducts: true, via: 'webhook' }).catch(async (err) => {
          await log('webhook', `Video build trigger failed: ${(err as Error).message}`, 'error');
        }),
      );
    }

    return ok({
      message: hasNew
        ? `Detected ${sync.newProductsQueue.length} new product(s) from Machiavelli — video generation started.`
        : 'Synced with Machiavelli — no new unpromoted products detected.',
      monitor: sync.monitor,
      newEvents: sync.newEvents,
      newProductsQueue: sync.newProductsQueue,
      videoTriggered: hasNew,
    });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), 500);
  }
}

export async function GET(req: NextRequest) {
  const auth = await isAuthorized(req);
  if (auth.misconfigured) {
    return fail('Save MACHIAVELLI_WEBHOOK_SECRET in Settings → Connections first.', 503);
  }
  if (!auth.allowed) {
    return fail('Unauthorized webhook request.', 401);
  }
  const sync = await runStoreMonitor(false, { via: 'poll' });
  return ok({
    endpoint: '/api/webhooks/machiavelli',
    method: 'POST',
    monitor: sync.monitor,
    newProductsQueue: sync.newProductsQueue,
  });
}
