import type { Campaign, Product, TrackingEvent, WebsiteConfig } from '../types';
import { hashId, readDB, todayStr, updateDB } from '../store';

// ─────────────────────────────────────────────────────────────────────────────
// Traffic Intelligence: UTM builder, short-link click tracking, and honest
// recommendations computed only from real recorded data.
// ─────────────────────────────────────────────────────────────────────────────

export function buildUtmUrl(
  base: string,
  utm: { source: string; medium: string; campaign: string; content?: string; term?: string },
): string {
  try {
    const u = new URL(base);
    if (utm.source) u.searchParams.set('utm_source', utm.source);
    if (utm.medium) u.searchParams.set('utm_medium', utm.medium);
    if (utm.campaign) u.searchParams.set('utm_campaign', utm.campaign);
    if (utm.content) u.searchParams.set('utm_content', utm.content);
    if (utm.term) u.searchParams.set('utm_term', utm.term);
    return u.toString();
  } catch {
    return base;
  }
}

export function newShortCode(): string {
  return hashId(`${Date.now()}:${Math.random()}`).slice(0, 7);
}

export async function createCampaign(input: {
  promotionId: string | null;
  product: Product | null;
  platform: string;
  base: string;
  productName: string;
  utm: { source: string; medium: string; campaign: string; content: string; term: string };
}): Promise<Campaign> {
  const code = newShortCode();
  const url = buildUtmUrl(input.base, input.utm);
  const campaign: Campaign = {
    id: hashId(`${code}:${url}`),
    promotionId: input.promotionId,
    name: input.utm.campaign,
    productId: input.product?.id ?? null,
    productName: input.productName,
    platform: input.platform,
    utm: input.utm,
    url,
    shortCode: code,
    createdAt: new Date().toISOString(),
    metrics: { impressions: null, clicks: null, visits: null, notes: '', updatedAt: null },
  };
  await updateDB((db) => {
    db.campaigns.unshift(campaign);
    db.shortLinks.unshift({
      code,
      target: url,
      platform: input.platform,
      campaignId: campaign.id,
      createdAt: campaign.createdAt,
      label: `${input.productName} · ${input.platform}`,
    });
    return undefined;
  });
  return campaign;
}

export async function trackClick(code: string, referer: string | null, ua: string | null): Promise<string | null> {
  const db = await readDB();
  const link = db.shortLinks.find((l) => l.code === code);
  if (!link) return null;
  const event: TrackingEvent = {
    id: hashId(`${code}:${Date.now()}:${Math.random()}`),
    ts: new Date().toISOString(),
    code,
    target: link.target,
    referer,
    ua,
    platform: link.platform,
  };
  await updateDB((d) => {
    d.events.push(event);
    if (d.events.length > 5000) d.events = d.events.slice(-5000);
    const camp = d.campaigns.find((c) => c.id === link.campaignId);
    if (camp) {
      camp.metrics.clicks = (camp.metrics.clicks ?? 0) + 1;
      camp.metrics.updatedAt = new Date().toISOString();
    }
    return undefined;
  });
  return link.target;
}

export interface Insight {
  title: string;
  detail: string;
  kind: 'opportunity' | 'warning' | 'info';
}

/** Recommendations computed strictly from recorded data — never invented numbers. */
export async function generateInsights(): Promise<Insight[]> {
  const db = await readDB();
  const insights: Insight[] = [];
  const campaigns = db.campaigns;

  if (campaigns.length === 0) {
    insights.push({
      title: 'Not enough data yet',
      detail: 'Create tracked campaign links and record impressions/visits after publishing. Recommendations appear once real numbers are in.',
      kind: 'info',
    });
    return insights;
  }

  // Category performance
  const byCategory = new Map<string, { clicks: number; visits: number; n: number }>();
  for (const c of campaigns) {
    const prod = db.products.find((p) => p.id === c.productId);
    const cat = prod?.category ?? 'uncategorized';
    const agg = byCategory.get(cat) ?? { clicks: 0, visits: 0, n: 0 };
    agg.clicks += c.metrics.clicks ?? 0;
    agg.visits += c.metrics.visits ?? 0;
    agg.n += 1;
    byCategory.set(cat, agg);
  }
  const sortedCats = [...byCategory.entries()].sort((a, b) => b[1].clicks + b[1].visits - (a[1].clicks + a[1].visits));
  if (sortedCats.length > 0 && sortedCats[0][1].clicks + sortedCats[0][1].visits > 0) {
    const [cat, agg] = sortedCats[0];
    insights.push({
      title: `"${cat}" is your strongest category`,
      detail: `Across ${agg.n} campaign(s) it recorded ${agg.clicks} tracked click(s) and ${agg.visits} recorded visit(s) — the highest of any category. Consider promoting more products from it.`,
      kind: 'opportunity',
    });
    const weakest = sortedCats[sortedCats.length - 1];
    if (weakest[0] !== cat && weakest[1].n >= 2 && weakest[1].clicks + weakest[1].visits === 0) {
      insights.push({
        title: `"${weakest[0]}" campaigns show no tracked engagement`,
        detail: `${weakest[1].n} campaigns in this category recorded zero tracked clicks/visits. Try a different creative style or drop the category temporarily.`,
        kind: 'warning',
      });
    }
  }

  // Platform performance
  const byPlatform = new Map<string, { clicks: number; n: number }>();
  for (const c of campaigns) {
    const agg = byPlatform.get(c.platform) ?? { clicks: 0, n: 0 };
    agg.clicks += c.metrics.clicks ?? 0;
    agg.n += 1;
    byPlatform.set(c.platform, agg);
  }
  const bestPlatform = [...byPlatform.entries()].sort((a, b) => b[1].clicks - a[1].clicks)[0];
  if (bestPlatform && bestPlatform[1].clicks > 0) {
    insights.push({
      title: `${bestPlatform[0]} drives the most tracked clicks`,
      detail: `${bestPlatform[1].clicks} click(s) across ${bestPlatform[1].n} campaign(s). Prioritise this platform's format when scheduling daily downloads.`,
      kind: 'opportunity',
    });
  }

  // Zero-click campaigns
  const zeroClicks = campaigns.filter((c) => (c.metrics.clicks ?? 0) === 0 && (c.metrics.impressions ?? 0) > 200);
  if (zeroClicks.length > 0) {
    insights.push({
      title: `${zeroClicks.length} campaign(s) with impressions but no clicks`,
      detail: `Products: ${[...new Set(zeroClicks.map((c) => c.productName))].slice(0, 3).join(', ')}. The creative may need a stronger hook or clearer CTA — try the Bold poster style or the curiosity caption.`,
      kind: 'warning',
    });
  }

  // Products worth re-promoting (respecting the no-repeat window)
  const promoByProduct = new Map<string, { clicks: number; visits: number }>();
  for (const p of db.promotions) {
    const agg = promoByProduct.get(p.productId) ?? { clicks: 0, visits: 0 };
    agg.clicks += p.performance.clicks ?? 0;
    agg.visits += p.performance.visits ?? 0;
    promoByProduct.set(p.productId, agg);
  }
  const topProduct = [...promoByProduct.entries()].sort((a, b) => b[1].clicks + b[1].visits - (a[1].clicks + a[1].visits))[0];
  if (topProduct && topProduct[1].clicks + topProduct[1].visits > 0) {
    const prod = db.products.find((p) => p.id === topProduct[0]);
    if (prod) {
      insights.push({
        title: `"${prod.name}" earned real engagement`,
        detail: `${topProduct[1].clicks} click(s) + ${topProduct[1].visits} visit(s) recorded. After the ${db.settings.noRepeatDays}-day no-repeat window, this product deserves another round.`,
        kind: 'opportunity',
      });
    }
  }

  if (insights.length === 0) {
    insights.push({
      title: 'Keep recording results',
      detail: 'Data exists but no strong pattern yet. Update campaign metrics after each post so recommendations can sharpen.',
      kind: 'info',
    });
  }
  return insights;
}

export async function updateCampaignMetrics(
  campaignId: string,
  metrics: { impressions?: number | null; clicks?: number | null; visits?: number | null; notes?: string },
): Promise<{ ok: boolean; message: string }> {
  return updateDB((db) => {
    const c = db.campaigns.find((x) => x.id === campaignId);
    if (!c) return { ok: false, message: 'Campaign not found' };
    if (metrics.impressions !== undefined) c.metrics.impressions = metrics.impressions;
    if (metrics.clicks !== undefined) c.metrics.clicks = metrics.clicks;
    if (metrics.visits !== undefined) c.metrics.visits = metrics.visits;
    if (metrics.notes !== undefined) c.metrics.notes = metrics.notes;
    c.metrics.updatedAt = new Date().toISOString();
    return { ok: true, message: 'Metrics updated' };
  });
}

export function defaultUtm(config: WebsiteConfig, productName: string, platform: string): Campaign['utm'] {
  return {
    source: platform,
    medium: 'social',
    campaign: `daily-${todayStr()}`,
    content: productName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40),
    term: '',
  };
}
