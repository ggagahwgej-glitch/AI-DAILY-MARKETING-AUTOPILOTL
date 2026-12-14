import { readDB, updateDB, todayStr } from '@/lib/store';
import { ensurePromotion } from '@/lib/promotion';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  const db = await readDB();
  return ok({ promotions: db.promotions, noRepeatDays: db.settings.noRepeatDays });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    action: 'status' | 'content' | 'performance' | 'published';
    promotionId: string;
    productId?: string;
    productName?: string;
    status?: string;
    content?: Record<string, boolean | string[] | string | null>;
    performance?: { impressions?: number | null; clicks?: number | null; visits?: number | null; notes?: string };
    platforms?: string[];
  };
  // Self-heal first (outside updateDB — never nest it): ephemeral serverless
  // storage can lose the record between requests.
  const healed = await ensurePromotion(body);
  if ('error' in healed) return fail(healed.error);
  return updateDB((db) => {
    const rec = db.promotions.find((p) => p.id === body.promotionId);
    if (!rec) return fail('Promotion not found');

    if (body.action === 'status' && body.status) {
      rec.status = body.status as typeof rec.status;
      if (body.status === 'approved') rec.promotionDate = rec.promotionDate ?? todayStr();
      return ok({ message: `Status → ${body.status}` });
    }
    if (body.action === 'content' && body.content) {
      Object.assign(rec.content, body.content);
      return ok({ message: 'Content state updated' });
    }
    if (body.action === 'performance' && body.performance) {
      rec.performance = { ...rec.performance, ...body.performance };
      return ok({ message: 'Performance recorded' });
    }
    if (body.action === 'published') {
      rec.status = 'published';
      rec.publishedAt = new Date().toISOString();
      rec.publishedPlatforms = body.platforms ?? rec.publishedPlatforms;
      return ok({ message: 'Marked as published (manual confirmation recorded).' });
    }
    return fail('Unknown action');
  });
}
