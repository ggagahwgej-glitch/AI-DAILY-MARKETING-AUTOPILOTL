import { computeLearnings } from '@/lib/memory';
import { readDB } from '@/lib/store';
import { ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  const db = await readDB();
  const learnings = await computeLearnings();
  return ok({
    memory: db.memory,
    learnings,
    briefs: Object.values(db.briefs).slice(-10).reverse(),
  });
}
