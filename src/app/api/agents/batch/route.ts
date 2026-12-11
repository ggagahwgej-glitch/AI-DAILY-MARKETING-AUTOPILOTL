import { runBatch } from '@/lib/agents/cmia';
import { log } from '@/lib/store';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * POST /api/agents/batch — MONTHLY CONTENT PACK generator.
 * Body: { days?: 1..30 } — generates complete daily packages (product pick,
 * creative brief, captions, posters, poster-to-video MP4, voiceover) for the
 * next N days, stopping at the time budget. Call again to continue — the
 * no-repeat memory ensures no product is used twice.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { days?: number };
    const report = await runBatch({ days: body.days ?? 30 });
    await log('agents.batch', `Batch finished: ${report.completed.length} generated, ${report.skipped.length} skipped${report.outOfTime ? ' (time budget reached — call again to continue)' : ''}`, 'success');
    return ok({ message: report.message, report });
  } catch (err) {
    await log('agents.batch', `Batch failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    return fail(err instanceof Error ? err.message : String(err));
  }
}

export async function GET() {
  return ok({ hint: 'POST { "days": 1..30 } to generate the monthly content pack.' });
}
