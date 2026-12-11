import { readDB } from '@/lib/store';
import { ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  const db = await readDB();
  return ok({
    reports: Object.values(db.qcReports).sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 10),
  });
}
