import { readDB, log } from '@/lib/store';
import { runDailyAutomation } from '@/lib/automation';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function authorize(req: Request): Promise<boolean> {
  const db = await readDB();
  const secret = req.headers.get('x-automation-secret') ?? new URL(req.url).searchParams.get('secret');
  return Boolean(secret && secret === db.settings.automationSecret);
}

/** Cron-compatible endpoint: GET/POST /api/automation?secret=...  (or X-Automation-Secret header) */
export async function GET(req: Request) {
  if (!(await authorize(req))) return fail('Unauthorized — provide the automation secret', 401);
  const report = await runDailyAutomation('cron');
  return ok({ report });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { trigger?: 'manual' | 'cron' };
  if (body.trigger === 'cron' && !(await authorize(req))) return fail('Unauthorized', 401);
  if (body.trigger !== 'cron' && !(await authorize(req))) {
    // In-app "Run now" from the dashboard — allowed while the user is operating the app
    await log('automation', 'Manual automation run requested from dashboard');
  }
  const report = await runDailyAutomation(body.trigger === 'cron' ? 'cron' : 'manual');
  return ok({ report });
}
