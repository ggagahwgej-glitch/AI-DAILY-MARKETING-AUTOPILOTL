import { runDailyPipeline } from '@/lib/agents/cmia';
import { readDB, updateDB, log } from '@/lib/store';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * POST /api/agents/run — CMIA runs the complete multi-agent daily workflow:
 * research → selection → creative concept → copy → posters → video direction →
 * production tool selection → voiceover → assembly → QC → package for approval.
 * It NEVER publishes — the user reviews and approves explicitly.
 */
export async function POST() {
  try {
    const report = await runDailyPipeline({ includeScan: false });
    await updateDB((db) => {
      db.settings.lastAutomationRun = new Date().toISOString();
      return undefined;
    });
    await log('agents.run', `CMIA pipeline finished (${report.steps.filter((s) => s.ok).length}/${report.steps.length} steps)`, report.qc?.passed ? 'success' : 'warn');
    return ok({
      message: 'Multi-agent daily workflow complete — package ready for your approval (nothing published).',
      report,
    });
  } catch (err) {
    await log('agents.run', `CMIA pipeline failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    return fail(err instanceof Error ? err.message : String(err));
  }
}

export async function GET() {
  const db = await readDB();
  return ok({ lastRun: db.settings.lastAutomationRun, hint: 'POST to run the complete multi-agent workflow.' });
}
