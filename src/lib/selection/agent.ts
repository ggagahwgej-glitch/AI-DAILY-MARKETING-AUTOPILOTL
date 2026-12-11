import type { Product, PromotionRecord, WebsiteConfig } from '../types';
import { emptyContent, hashId, readDB, todayStr, updateDB } from '../store';

// ─────────────────────────────────────────────────────────────────────────────
// Daily Product Selection Agent — with persistent no-repeat memory.
// ─────────────────────────────────────────────────────────────────────────────

export interface SelectionScore {
  product: Product;
  total: number;
  factors: { name: string; score: number; note: string }[];
  eligible: boolean;
  blockedReason?: string;
}

function daysBetween(a: string, b: string): number {
  return Math.abs((new Date(a).getTime() - new Date(b).getTime())) / 86400000;
}

export function eligibility(product: Product, promotions: PromotionRecord[], noRepeatDays: number, config: WebsiteConfig): { eligible: boolean; reason?: string } {
  if (product.images.length < Math.max(1, config.selectionPreferences.minImages)) {
    return { eligible: false, reason: `Needs at least ${config.selectionPreferences.minImages} product image(s)` };
  }
  if (config.categoryFilters.length > 0) {
    const cat = (product.category ?? '').toLowerCase();
    if (!config.categoryFilters.some((f) => cat.includes(f.toLowerCase()))) {
      return { eligible: false, reason: `Category "${product.category ?? 'uncategorized'}" excluded by filters` };
    }
  }
  const last = promotions
    .filter((p) => p.productId === product.id && p.status !== 'rejected')
    .sort((a, b) => b.selectionDate.localeCompare(a.selectionDate))[0];
  if (last) {
    const gap = daysBetween(todayStr(), last.selectionDate);
    if (gap < noRepeatDays) {
      return { eligible: false, reason: `Promoted ${gap.toFixed(0)} days ago — no-repeat window is ${noRepeatDays} days` };
    }
  }
  return { eligible: true };
}

export function scoreProduct(
  product: Product,
  products: Product[],
  promotions: PromotionRecord[],
  config: WebsiteConfig,
  noRepeatDays: number,
  seed: number,
): SelectionScore {
  const factors: SelectionScore['factors'] = [];
  const el = eligibility(product, promotions, noRepeatDays, config);

  // 1. Visual appeal — number & presence of real product images
  const imgScore = Math.min(25, product.images.length * 10);
  factors.push({ name: 'Visual appeal', score: imgScore, note: `${product.images.length} product image(s) on file` });

  // 2. Information completeness (marketing potential needs real facts to work with)
  const fields = [product.description, product.price, product.category, product.highlights.length ? product.highlights : null, product.availability];
  const present = fields.filter(Boolean).length;
  const completeScore = config.selectionPreferences.preferComplete ? (present / fields.length) * 25 : 12;
  factors.push({
    name: 'Information quality',
    score: completeScore,
    note: `${present}/${fields.length} data fields available${product.missing.length ? ` (missing: ${product.missing.join(', ')})` : ''}`,
  });

  // 3. Category diversity — favor categories not promoted recently
  const recentPromos = promotions.filter((p) => p.status !== 'rejected' && daysBetween(todayStr(), p.selectionDate) <= noRepeatDays);
  const catCount = new Map<string, number>();
  for (const promo of recentPromos) {
    const promotedProduct = products.find((pp) => pp.id === promo.productId);
    const c = promotedProduct?.category ?? 'uncategorized';
    catCount.set(c, (catCount.get(c) ?? 0) + 1);
  }
  const cat = product.category ?? 'uncategorized';
  const priorInCat = catCount.get(cat) ?? 0;
  const diversityScore = Math.max(0, 20 - priorInCat * 6);
  factors.push({
    name: 'Category diversity',
    score: diversityScore,
    note: `"${cat}"${priorInCat > 0 ? ` promoted ${priorInCat} time(s) in the last ${noRepeatDays} days` : ' not promoted recently'}`,
  });

  // 4. Preference boost
  let prefScore = 10;
  const prefs = config.selectionPreferences;
  if (prefs.preferCategories.some((c) => cat.toLowerCase().includes(c.toLowerCase()))) {
    prefScore += 10;
  }
  if (prefs.avoidCategories.some((c) => cat.toLowerCase().includes(c.toLowerCase()))) {
    prefScore -= 15;
  }
  factors.push({ name: 'Category preference', score: prefScore, note: prefs.preferCategories.length ? `Preferred: ${prefs.preferCategories.join(', ')}` : 'No category preference set' });

  // 5. Past promotion performance (real engagement data only)
  const past = promotions.filter((p) => p.productId === product.id);
  const clicks = past.reduce((s, p) => s + (p.performance.clicks ?? 0), 0);
  const perfScore = Math.min(15, clicks * 2);
  factors.push({
    name: 'Past performance',
    score: perfScore,
    note: clicks > 0 ? `${clicks} tracked click(s) from previous promotion(s)` : 'No prior tracked engagement',
  });

  // 6. Deterministic daily jitter for fairness between comparable products
  const jitter = ((hashId(`${product.id}:${seed}`).charCodeAt(0) % 100) / 100) * 8;
  factors.push({ name: 'Daily variation', score: jitter, note: 'Keeps selection fresh among equally strong products' });

  const total = factors.reduce((s, f) => s + f.score, 0);
  return { product, total, factors, eligible: el.eligible, blockedReason: el.reason };
}

export interface SelectionResult {
  product: Product | null;
  reason: string;
  scores: SelectionScore[];
  seed: number;
  eligibleCount: number;
  promotionId: string | null;
}

export async function selectDailyProduct(opts: { forceNewSeed?: boolean; excludeIds?: string[] } = {}): Promise<SelectionResult> {
  const db = await readDB();
  const { products, promotions, settings, website } = db;

  if (products.length === 0) {
    return { product: null, reason: 'The product catalogue is empty. Run a website scan first.', scores: [], seed: 0, eligibleCount: 0, promotionId: null };
  }

  const today = todayStr();
  const existingToday = promotions
    .filter((p) => p.selectionDate === today && p.status !== 'rejected')
    .sort((a, b) => (b.promotionDate ?? b.selectionDate).localeCompare(a.promotionDate ?? a.selectionDate))[0];

  // If today already has an active record and the caller isn't re-rolling, keep it
  if (existingToday && !opts.forceNewSeed) {
    const existingProduct = products.find((p) => p.id === existingToday.productId) ?? null;
    return {
      product: existingProduct,
      reason: existingToday.reason,
      scores: [],
      seed: existingToday.seed,
      eligibleCount: existingProduct ? 1 : 0,
      promotionId: existingToday.id,
    };
  }

  const seedBase = opts.forceNewSeed ? Date.now() % 100000 : Number(today.replace(/-/g, '')) % 100000;
  const seed = seedBase + (opts.forceNewSeed ? Math.floor(Math.random() * 999) : 0);

  const scores = products
    .filter((p) => !(opts.excludeIds ?? []).includes(p.id))
    .map((p) => scoreProduct(p, products, promotions, website, settings.noRepeatDays, seed))
    .sort((a, b) => Number(a.eligible) - Number(b.eligible) || b.total - a.total);

  const eligible = scores.filter((s) => s.eligible);
  const winner = eligible[0] ?? null;

  if (!winner) {
    return {
      product: null,
      reason:
        eligible.length === 0
          ? `No eligible products today. Most common reason: every product is inside the ${settings.noRepeatDays}-day no-repeat window, or lacks images. Lower the no-repeat period in Settings or add new products.`
          : 'No suitable product found.',
      scores: scores.slice(0, 12),
      seed,
      eligibleCount: 0,
      promotionId: null,
    };
  }

  // Build the human-readable "why selected" explanation from real factor values
  const topFactors = [...winner.factors].sort((a, b) => b.score - a.score).slice(0, 3);
  const reason = [
    `Selected "${winner.product.name}" (score ${winner.total.toFixed(0)}/103).`,
    ...topFactors.map((f) => `${f.name}: ${f.note}.`),
    winner.product.price ? `Price on file: ${winner.product.price.value}${winner.product.price.currency ? ' ' + winner.product.price.currency : ''}.` : 'Price: unavailable on the website.',
  ].join(' ');

  // Persist as today's suggestion. Rule: exactly ONE active record per day.
  // Regenerating replaces today's record unless it is already published.
  const result = await updateDB<{ ok: boolean; message: string; promotionId: string | null }>((db2) => {
    const todays = db2.promotions.filter((p) => p.selectionDate === today && p.status !== 'rejected');
    const publishedToday = todays.find((p) => p.status === 'published');
    if (publishedToday) {
      return {
        ok: false,
        message: `Today's product "${publishedToday.productName}" is already published. The day is closed — pick a different date or unpublish first.`,
        promotionId: publishedToday.id,
      };
    }

    // Drop previous non-published records for today (they are replaced)
    const previous = todays[todays.length - 1];
    db2.promotions = db2.promotions.filter((p) => !(p.selectionDate === today && p.status !== 'rejected'));

    const rec: PromotionRecord = {
      id: previous?.id ?? hashId(`${winner.product.id}:${today}:${seed}`),
      productId: winner.product.id,
      productName: winner.product.name,
      productUrl: winner.product.url,
      selectionDate: today,
      promotionDate: null,
      reason,
      status: 'suggested',
      seed,
      content: emptyContent(),
      publishedAt: null,
      publishedPlatforms: [],
      performance: previous?.performance ?? { impressions: null, clicks: null, visits: null, notes: '' },
    };
    db2.promotions.push(rec);
    return { ok: true, message: `Selected "${winner.product.name}".`, promotionId: rec.id };
  });

  if (!result.ok) {
    return { product: null, reason: result.message, scores: scores.slice(0, 12), seed, eligibleCount: eligible.length, promotionId: result.promotionId };
  }
  return { product: winner.product, reason, scores: scores.slice(0, 12), seed, eligibleCount: eligible.length, promotionId: result.promotionId };
}

export async function manualSelect(productId: string, note = 'Manually selected by the user.'): Promise<{ ok: boolean; message: string; promotionId?: string }> {
  const db = await readDB();
  const product = db.products.find((p) => p.id === productId);
  if (!product) return { ok: false, message: 'Product not found in the catalogue.' };

  const today = todayStr();
  return updateDB((db2) => {
    const todays = db2.promotions.filter((p) => p.selectionDate === today && p.status !== 'rejected');
    const publishedToday = todays.find((p) => p.status === 'published');
    if (publishedToday) {
      return {
        ok: false,
        message: `Today's product "${publishedToday.productName}" is already published — the day is closed for new selections.`,
      };
    }
    const previous = todays[todays.length - 1];
    db2.promotions = db2.promotions.filter((p) => !(p.selectionDate === today && p.status !== 'rejected'));

    const rec: PromotionRecord = {
      id: previous?.id ?? hashId(`${product.id}:${today}:manual`),
      productId: product.id,
      productName: product.name,
      productUrl: product.url,
      selectionDate: today,
      promotionDate: null,
      reason: note,
      status: 'suggested',
      seed: Date.now() % 100000,
      content: emptyContent(),
      publishedAt: null,
      publishedPlatforms: [],
      performance: previous?.performance ?? { impressions: null, clicks: null, visits: null, notes: '' },
    };
    db2.promotions.push(rec);
    return { ok: true, message: `"${product.name}" selected for today's promotion.`, promotionId: rec.id };
  });
}

/**
 * Select a product for a SPECIFIC date (used by the batch/monthly pack to
 * pre-generate upcoming days). Honors the one-record-per-day rule for that
 * date and the no-repeat memory via the caller's product choice.
 */
export async function manualSelectOnDate(
  productId: string,
  date: string,
  note = 'Pre-generated by the batch workflow.',
): Promise<{ ok: boolean; message: string; promotionId?: string }> {
  const db = await readDB();
  const product = db.products.find((p) => p.id === productId);
  if (!product) return { ok: false, message: 'Product not found in the catalogue.' };

  return updateDB((db2) => {
    const thatDay = db2.promotions.filter((p) => p.selectionDate === date && p.status !== 'rejected');
    const publishedThatDay = thatDay.find((p) => p.status === 'published');
    if (publishedThatDay) {
      return {
        ok: false,
        message: `Product for ${date} is already published — that day is closed.`,
      };
    }
    const previous = thatDay[thatDay.length - 1];
    db2.promotions = db2.promotions.filter((p) => !(p.selectionDate === date && p.status !== 'rejected'));

    const rec: PromotionRecord = {
      id: previous?.id ?? hashId(`${product.id}:${date}:batch`),
      productId: product.id,
      productName: product.name,
      productUrl: product.url,
      selectionDate: date,
      promotionDate: null,
      reason: note,
      status: 'suggested',
      seed: Date.now() % 100000,
      content: emptyContent(),
      publishedAt: null,
      publishedPlatforms: [],
      performance: previous?.performance ?? { impressions: null, clicks: null, visits: null, notes: '' },
    };
    db2.promotions.push(rec);
    return { ok: true, message: `"${product.name}" scheduled for ${date}.`, promotionId: rec.id };
  });
}

export async function setPromotionStatus(
  promotionId: string,
  status: PromotionRecord['status'],
): Promise<{ ok: boolean; message: string }> {
  return updateDB((db) => {
    const rec = db.promotions.find((p) => p.id === promotionId);
    if (!rec) return { ok: false, message: 'Promotion record not found.' };
    rec.status = status;
    if (status === 'approved' && !rec.promotionDate) rec.promotionDate = todayStr();
    if (status === 'published') {
      rec.publishedAt = new Date().toISOString();
    }
    return { ok: true, message: `Promotion marked as ${status}.` };
  });
}

export function promotionHistoryWindow(promotions: PromotionRecord[], noRepeatDays: number) {
  return promotions
    .filter((p) => daysBetween(todayStr(), p.selectionDate) <= noRepeatDays)
    .sort((a, b) => b.selectionDate.localeCompare(a.selectionDate));
}
