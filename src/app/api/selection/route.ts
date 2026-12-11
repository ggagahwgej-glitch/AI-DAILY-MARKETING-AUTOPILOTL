import { readDB, todayStr, updateDB, emptyContent } from '@/lib/store';
import { selectDailyProduct, manualSelect, setPromotionStatus, scoreProduct } from '@/lib/selection/agent';
import { ensurePromotion } from '@/lib/promotion';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  let db = await readDB();
  const today = todayStr();
  let promo = db.promotions
    .filter((p) => p.selectionDate === today && p.status !== 'rejected')
    .sort((a, b) => (b.promotionDate ?? b.selectionDate).localeCompare(a.promotionDate ?? a.selectionDate))[0] ?? null;

  // Lazily run today's selection (the daily agent's core behavior)
  if (!promo && db.products.length > 0) {
    const sel = await selectDailyProduct();
    db = await readDB();
    promo = db.promotions
      .filter((p) => p.selectionDate === today && p.status !== 'rejected')
      .sort((a, b) => (b.promotionDate ?? b.selectionDate).localeCompare(a.promotionDate ?? a.selectionDate))[0] ?? null;
    if (!promo && sel.product) {
      // selection was made but record lookup failed — fall through with null
    }
  }

  const product = promo ? db.products.find((p) => p.id === promo.productId) ?? null : null;

  // Scoreboard for transparency (top 8 candidates)
  const scores = db.products
    .map((p) => scoreProduct(p, db.products, db.promotions, db.website, db.settings.noRepeatDays, promo?.seed ?? 0))
    .sort((a, b) => Number(a.eligible) - Number(b.eligible) || b.total - a.total)
    .slice(0, 8);

  return ok({
    promo,
    product,
    scores,
    history: db.promotions.slice(0, 40),
    noRepeatDays: db.settings.noRepeatDays,
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    action: 'regenerate' | 'manual' | 'approve' | 'reject' | 'reset-today';
    productId?: string;
    productName?: string;
    promotionId?: string;
    note?: string;
  };

  switch (body.action) {
    case 'regenerate': {
      const res = await selectDailyProduct({ forceNewSeed: true });
      return ok({ message: res.product ? `New suggestion: "${res.product.name}".` : res.reason, ...res });
    }
    case 'manual': {
      if (!body.productId) return fail('productId required');
      const res = await manualSelect(body.productId, body.note);
      return res.ok ? ok({ message: res.message, promotionId: res.promotionId }) : fail(res.message);
    }
    case 'approve': {
      if (!body.promotionId) return fail('promotionId required');
      const healed = await ensurePromotion(body);
      if ('error' in healed) return fail(healed.error);
      const res = await setPromotionStatus(body.promotionId, 'approved');
      await updateDB((db) => {
        const r = db.promotions.find((p) => p.id === body.promotionId);
        if (r && !r.content) r.content = emptyContent();
        if (r) r.promotionDate = r.promotionDate ?? todayStr();
        return undefined;
      });
      return ok(res);
    }
    case 'reject': {
      if (!body.promotionId) return fail('promotionId required');
      const healed = await ensurePromotion(body);
      if ('error' in healed) return fail(healed.error);
      const res = await setPromotionStatus(body.promotionId, 'rejected');
      return ok(res);
    }
    case 'reset-today': {
      await updateDB((db) => {
        db.promotions = db.promotions.filter((p) => !(p.selectionDate === todayStr() && p.status === 'suggested'));
        return undefined;
      });
      return ok({ message: "Today's suggestion cleared." });
    }
    default:
      return fail('Unknown action');
  }
}
