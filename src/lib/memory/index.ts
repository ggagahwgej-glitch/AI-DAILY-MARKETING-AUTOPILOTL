import { readDB, todayStr, updateDB } from '../store';
import type { CreativeBrief, MarketingMemory } from '../types';

// ─────────────────────────────────────────────────────────────────────────────
// Persistent marketing memory — the self-improving part of the brain.
// Remembers concepts, hooks, styles, providers and real campaign results.
// Learnings are computed ONLY from recorded metrics — never invented.
// ─────────────────────────────────────────────────────────────────────────────

export async function getMemory(): Promise<MarketingMemory> {
  return (await readDB()).memory;
}

export async function recordBriefUse(brief: CreativeBrief, category: string | null): Promise<void> {
  await updateDB((db) => {
    db.memory.conceptsUsed.push({ concept: brief.concept, category, productId: brief.productId, date: todayStr() });
    db.memory.hooksUsed.push({ hook: brief.hook, productId: brief.productId, date: todayStr() });
    db.memory.stylesUsed.push({
      posterStyle: brief.poster.styleId,
      videoStyle: brief.video.style,
      concept: brief.concept,
      productId: brief.productId,
      date: todayStr(),
    });
    // Trim to the last 200 entries each
    if (db.memory.conceptsUsed.length > 200) db.memory.conceptsUsed = db.memory.conceptsUsed.slice(-200);
    if (db.memory.hooksUsed.length > 200) db.memory.hooksUsed = db.memory.hooksUsed.slice(-200);
    if (db.memory.stylesUsed.length > 200) db.memory.stylesUsed = db.memory.stylesUsed.slice(-200);
    return undefined;
  });
}

export async function recordProviderUse(provider: string, category: string, ok: boolean): Promise<void> {
  await updateDB((db) => {
    db.memory.providersUsed.push({ provider, category, date: todayStr(), ok });
    if (db.memory.providersUsed.length > 300) db.memory.providersUsed = db.memory.providersUsed.slice(-300);
    return undefined;
  });
}

/** Concepts already used for a category recently — the Director avoids these. */
export async function recentConceptsFor(category: string | null, limit = 6): Promise<string[]> {
  const mem = await getMemory();
  return mem.conceptsUsed
    .filter((c) => (category ? c.category === category : true))
    .slice(-limit)
    .map((c) => c.concept);
}

export async function recentStyles(limit = 8): Promise<{ posterStyle: string; videoStyle: string }[]> {
  const mem = await getMemory();
  return mem.stylesUsed.slice(-limit).map((s) => ({ posterStyle: s.posterStyle, videoStyle: s.videoStyle }));
}

export interface CreativeLearnings {
  /** Empty when there is not enough real data — we never invent numbers */
  hasData: boolean;
  summary: string;
  preferredCategories: string[];
  avoidCategories: string[];
  preferredPosterStyles: string[];
  preferredVideoStyles: string[];
  preferredConcepts: string[];
  hookInsights: string[];
  basedOn: { campaigns: number; campaignsWithMetrics: number };
}

/**
 * Compute creative learnings from REAL campaign metrics only.
 * Campaigns without recorded metrics contribute nothing to the preferences.
 */
export async function computeLearnings(): Promise<CreativeLearnings> {
  const db = await readDB();
  const campaigns = db.campaigns;
  const withMetrics = campaigns.filter((c) => (c.metrics.clicks ?? 0) + (c.metrics.visits ?? 0) > 0);

  const base: CreativeLearnings = {
    hasData: false,
    summary: 'Not enough recorded engagement yet. Preferences appear once campaigns have tracked clicks/visits.',
    preferredCategories: [],
    avoidCategories: [],
    preferredPosterStyles: [],
    preferredVideoStyles: [],
    preferredConcepts: [],
    hookInsights: [],
    basedOn: { campaigns: campaigns.length, campaignsWithMetrics: withMetrics.length },
  };
  if (withMetrics.length === 0) return base;

  // Category performance (via campaign → product → category)
  const byCat = new Map<string, { engagement: number; n: number }>();
  for (const c of withMetrics) {
    const prod = db.products.find((p) => p.id === c.productId);
    const cat = prod?.category ?? 'uncategorized';
    const agg = byCat.get(cat) ?? { engagement: 0, n: 0 };
    agg.engagement += (c.metrics.clicks ?? 0) + (c.metrics.visits ?? 0);
    agg.n += 1;
    byCat.set(cat, agg);
  }
  const cats = [...byCat.entries()].sort((a, b) => b[1].engagement / b[1].n - a[1].engagement / a[1].n);

  // Style performance via promotion content + memory styles
  const byPoster = new Map<string, { engagement: number; n: number }>();
  const byVideo = new Map<string, { engagement: number; n: number }>();
  const byConcept = new Map<string, { engagement: number; n: number }>();
  for (const c of withMetrics) {
    const engagement = (c.metrics.clicks ?? 0) + (c.metrics.visits ?? 0);
    const brief = c.promotionId ? db.briefs[c.promotionId] : null;
    const styles = c.promotionId ? db.memory.stylesUsed.find((s) => s.productId === c.productId) : null;
    const posterStyle = brief?.poster.styleId ?? styles?.posterStyle;
    const videoStyle = brief?.video.style ?? styles?.videoStyle;
    const concept = brief?.concept ?? styles?.concept;
    if (posterStyle) {
      const agg = byPoster.get(posterStyle) ?? { engagement: 0, n: 0 };
      agg.engagement += engagement;
      agg.n += 1;
      byPoster.set(posterStyle, agg);
    }
    if (videoStyle) {
      const agg = byVideo.get(videoStyle) ?? { engagement: 0, n: 0 };
      agg.engagement += engagement;
      agg.n += 1;
      byVideo.set(videoStyle, agg);
    }
    if (concept) {
      const agg = byConcept.get(concept) ?? { engagement: 0, n: 0 };
      agg.engagement += engagement;
      agg.n += 1;
      byConcept.set(concept, agg);
    }
  }

  const top = <M extends Map<string, { engagement: number; n: number }>>(m: M) =>
    [...m.entries()].sort((a, b) => b[1].engagement / b[1].n - a[1].engagement / a[1].n);

  const catRanks = top(byCat);
  const posterRanks = top(byPoster);
  const videoRanks = top(byVideo);
  const conceptRanks = top(byConcept);

  const learnings: CreativeLearnings = {
    hasData: true,
    summary: `Based on ${withMetrics.length} campaign(s) with recorded engagement out of ${campaigns.length} total.`,
    preferredCategories: catRanks.filter(([, v]) => v.engagement > 0).slice(0, 2).map(([k]) => k),
    avoidCategories: catRanks.slice(-1).filter(([, v]) => v.engagement === 0 && v.n >= 2).map(([k]) => k),
    preferredPosterStyles: posterRanks.filter(([, v]) => v.engagement > 0).slice(0, 2).map(([k]) => k),
    preferredVideoStyles: videoRanks.filter(([, v]) => v.engagement > 0).slice(0, 2).map(([k]) => k),
    preferredConcepts: conceptRanks.filter(([, v]) => v.engagement > 0).slice(0, 2).map(([k]) => k),
    hookInsights: db.memory.hooksUsed.slice(-5).map((h) => h.hook),
    basedOn: base.basedOn,
  };

  // Persist a learning snapshot (keep last 20)
  await updateDB((d) => {
    d.memory.learnings.push({
      at: new Date().toISOString(),
      kind: 'creative-performance',
      summary: learnings.summary +
        (learnings.preferredCategories.length ? ` Top categories: ${learnings.preferredCategories.join(', ')}.` : '') +
        (learnings.preferredPosterStyles.length ? ` Top poster styles: ${learnings.preferredPosterStyles.join(', ')}.` : ''),
    });
    if (d.memory.learnings.length > 20) d.memory.learnings = d.memory.learnings.slice(-20);
    return undefined;
  });

  return learnings;
}
