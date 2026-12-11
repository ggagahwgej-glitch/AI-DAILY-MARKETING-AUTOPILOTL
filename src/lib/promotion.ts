import { readDB, updateDB, log, todayStr, hashId, emptyContent } from './store';
import type { Database, Product, PromotionRecord } from './types';

export type PromoRef = { promotionId?: string; productId?: string; productName?: string };

/**
 * Resolve a promotion record, SELF-HEALING after ephemeral storage resets.
 *
 * Vercel serverless instances each have their own /tmp database: a promotion
 * created on one instance can be missing on the very next request (cold
 * start, different lambda). The product catalogue, however, is seeded on
 * every fresh instance — so given the product (id or exact name) we can
 * re-create the record with the SAME id the client already holds, and the
 * whole generate → assemble → export flow keeps working without user action.
 */
export async function ensurePromotion(
  body: PromoRef,
): Promise<{ rec: PromotionRecord; db: Database; product: Product } | { error: string }> {
  const db = await readDB();

  const found = body.promotionId ? db.promotions.find((p) => p.id === body.promotionId) : undefined;
  if (found) {
    const product = db.products.find((p) => p.id === found.productId);
    if (!product) return { error: 'Product missing from catalogue' };
    return { rec: found, db, product };
  }

  // Heal path: rebuild the record from product identity alone.
  const product: Product | undefined =
    (body.productId ? db.products.find((p) => p.id === body.productId) : undefined) ??
    (body.productName ? db.products.find((p) => p.name === body.productName) : undefined);
  if (!product) return { error: 'Promotion not found — select a product first (open Daily Product and pick today’s item).' };

  const today = todayStr();
  const rec: PromotionRecord = {
    id: body.promotionId ?? hashId(`heal:${product.id}:${today}`),
    productId: product.id,
    productName: product.name,
    productUrl: product.url,
    selectionDate: today,
    promotionDate: null,
    reason: 'Recovered after serverless storage reset (browser session continued).',
    status: 'suggested',
    seed: 0,
    content: emptyContent(),
    publishedAt: null,
    publishedPlatforms: [],
    performance: { impressions: null, clicks: null, visits: null, notes: '' },
  };
  await updateDB((d) => {
    if (!d.promotions.some((p) => p.id === rec.id)) d.promotions.push(rec);
    return undefined;
  });
  await log('selection', `Promotion record recovered for "${product.name}" (serverless storage reset)`, 'info');
  return { rec, db, product };
}
