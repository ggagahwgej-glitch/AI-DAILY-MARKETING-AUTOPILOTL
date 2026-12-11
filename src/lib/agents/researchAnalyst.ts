import type { Product, PromotionRecord, WebsiteConfig, AppSettings, AgentId } from '../types';
import { scoreProduct, eligibility } from '../selection/agent';
import { brainComplete } from '../brain';
import { recordDecision, todayStr } from '../store';
import { computeLearnings, type CreativeLearnings } from '../memory';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT A — Product Research Analyst
// Reads products exclusively from the connected user website. Analyses data
// completeness, visual appeal, category mix and marketing potential, then
// recommends the daily product. Scoring core is deterministic; the brain can
// enrich the analysis and re-rank among the top eligible candidates.
// ─────────────────────────────────────────────────────────────────────────────

export interface ResearchOutput {
  productId: string | null;
  productName: string | null;
  reason: string;
  score: number;
  analysis: string;
  alternatives: { productId: string; name: string; score: number }[];
  eligibleCount: number;
  learnings: CreativeLearnings;
  source: 'brain' | 'local';
  factors: { name: string; score: number; note: string }[];
}

export async function researchAnalystRun(input: {
  products: Product[];
  promotions: PromotionRecord[];
  website: WebsiteConfig;
  settings: AppSettings;
  seed: number;
  excludeIds?: string[];
}): Promise<ResearchOutput> {
  const { products, promotions, website, settings, seed } = input;

  const scored = products
    .filter((p) => !(input.excludeIds ?? []).includes(p.id))
    .map((p) => scoreProduct(p, products, promotions, website, settings.noRepeatDays, seed))
    .sort((a, b) => Number(a.eligible) - Number(b.eligible) || b.total - a.total);
  const eligible = scored.filter((s) => s.eligible);
  const learnings = await computeLearnings();

  const base: ResearchOutput = {
    productId: eligible[0]?.product.id ?? null,
    productName: eligible[0]?.product.name ?? null,
    reason: eligible[0]
      ? `Selected "${eligible[0].product.name}" (score ${eligible[0].total.toFixed(0)}/103). ` +
        [...eligible[0].factors].sort((a, b) => b.score - a.score).slice(0, 3).map((f) => `${f.name}: ${f.note}.`).join(' ')
      : `No eligible products today — most are inside the ${settings.noRepeatDays}-day no-repeat window or lack images.`,
    score: eligible[0]?.total ?? 0,
    analysis: '',
    alternatives: eligible.slice(1, 4).map((s) => ({ productId: s.product.id, name: s.product.name, score: s.total })),
    eligibleCount: eligible.length,
    learnings,
    source: 'local',
    factors: eligible[0]?.factors ?? [],
  };

  if (eligible.length === 0) {
    await logDecision('research-analyst', 'Daily product research', base.reason, null, null, 'local', true, base.reason);
    return base;
  }

  // Brain enrichment: an independent marketing read on the top candidates
  try {
    const result = await brainComplete<{
      analysis: string;
      recommendedProductId?: string;
      reasonAdjustment?: string;
    }>({
      agent: 'Product Research Analyst',
      kind: 'reasoning',
      goal:
        'Review the top product candidates from the user\'s own website and write a short marketing analysis. ' +
        'Optionally recommend one of the listed candidate IDs if a clearly stronger marketing case exists (e.g. richer data, better visual potential).',
      schemaHint: '{ "analysis": string, "recommendedProductId": string|null, "reasonAdjustment": string|null }',
      constraints: [
        'Only use the verified candidate data provided.',
        'Do not invent product details, prices or ratings.',
        `Apply the no-repeat memory: ${settings.noRepeatDays} days.`,
        learnings.hasData ? `Learnings from real campaign data: ${learnings.summary}` : 'No performance data yet — judge on product data quality and marketing potential.',
      ],
      context: {
        date: todayStr(),
        candidates: eligible.slice(0, 5).map((s) => ({
          id: s.product.id,
          name: s.product.name,
          category: s.product.category,
          price: s.product.price,
          imageCount: s.product.images.length,
          dataFieldsPresent: 5 - s.product.missing.length,
          score: Math.round(s.total),
          topFactors: s.factors.slice(0, 3).map((f) => f.note),
        })),
      },
    });

    if (result.ok && result.data) {
      let winner = base;
      const overrideId = result.data.recommendedProductId;
      if (overrideId) {
        const override = eligible.find((s) => s.product.id === overrideId);
        if (override) {
          winner = {
            ...base,
            productId: override.product.id,
            productName: override.product.name,
            score: override.total,
            factors: override.factors,
            reason: `${base.reason} Brain re-rank: ${result.data.reasonAdjustment ?? 'stronger marketing case'}.`,
          };
        }
      }
      const out: ResearchOutput = {
        ...winner,
        analysis: result.data.analysis ?? '',
        source: 'brain',
      };
      await logDecision(
        'research-analyst',
        'Daily product research',
        `Recommended "${out.productName}"`,
        result.provider,
        result.model,
        'brain',
        true,
        out.reason,
      );
      return out;
    }
    void result;
  } catch {
    /* brain unavailable — deterministic analysis below */
  }

  const analysis =
    `Top candidate "${base.productName}" has ` +
    `${products.find((p) => p.id === base.productId)?.images.length ?? 0} real image(s) and ` +
    `${5 - (products.find((p) => p.id === base.productId)?.missing.length ?? 0)}/5 core data fields. ` +
    (learnings.hasData ? learnings.summary : 'No engagement history yet — rotating categories for diversity.');
  const out: ResearchOutput = { ...base, analysis, source: 'local' };
  await logDecision('research-analyst', 'Daily product research', `Recommended "${out.productName}"`, null, null, 'local', true, out.reason);
  return out;
}

export function checkEligibility(p: Product, promotions: PromotionRecord[], website: WebsiteConfig, settings: AppSettings) {
  return eligibility(p, promotions, settings.noRepeatDays, website);
}

async function logDecision(
  agent: AgentId,
  task: string,
  decision: string,
  provider: string | null,
  model: string | null,
  source: 'brain' | 'local' | 'engine',
  ok: boolean,
  detail: string,
) {
  await recordDecision({
    agent,
    agentName: agentNameMap[agent],
    task,
    decision,
    provider,
    model,
    source,
    ok,
    detail: detail.slice(0, 500),
    promotionId: null,
  });
}

export const agentNameMap: Record<AgentId, string> = {
  cmia: 'Chief Marketing Intelligence Agent',
  'research-analyst': 'Agent A · Product Research Analyst',
  'creative-director': 'Agent B · Creative Director',
  copywriter: 'Agent C · Copywriter',
  'image-designer': 'Agent D · Image Designer',
  'video-director': 'Agent E · Video Director',
  'video-producer': 'Agent F · Video Production Agent',
  'voice-artist': 'Agent G · Voice Artist',
  'quality-controller': 'Agent H · Quality Controller',
};
