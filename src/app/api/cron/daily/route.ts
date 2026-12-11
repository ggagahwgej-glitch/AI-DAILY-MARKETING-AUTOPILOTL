import { runDailyPipeline } from '@/lib/agents/cmia';
import { updateDB, log } from '@/lib/store';
import { ok, fail } from '@/lib/api';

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
    const report = await runDailyPipeline({ includeScan: true });
    await updateDB((db) => {
      db.settings.lastAutomationRun = new Date().toISOString();
      return undefined;
    });
    await log('cron', `Daily auto-run complete: ${report.product?.name ?? 'no product'} (${report.steps.filter((s) => s.ok).length}/${report.steps.length} steps)`, 'success');
    return ok({
      message: `Daily package generated for ${report.product?.name ?? 'no eligible product'} — ready for your approval (never auto-published).`,
      product: report.product,
      promotionId: report.promotionId,
      steps: report.steps,
    });
  } catch (err) {
    await log('cron', `Daily auto-run failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    return fail(err instanceof Error ? err.message : String(err));
  }
}
