import { readDB, updateDB, todayStr } from '@/lib/store';
import { CHECKLIST_ITEMS } from '@/lib/checklist';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  const db = await readDB();
  return ok({ checklist: db.checklist, items: CHECKLIST_ITEMS });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { key: string; done: boolean; promotionId?: string };
  if (!CHECKLIST_ITEMS.some((i) => i.key === body.key)) return fail('Unknown checklist item');
  await updateDB((db) => {
    if (db.checklist.date !== todayStr()) {
      db.checklist = { promotionId: body.promotionId ?? db.checklist.promotionId, date: todayStr(), items: {} };
    }
    if (body.promotionId) db.checklist.promotionId = body.promotionId;
    db.checklist.items[body.key] = body.done;
    return undefined;
  });
  return ok({ message: 'Checklist updated.' });
}
