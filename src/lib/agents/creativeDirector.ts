import type { CreativeBrief, Product, WebsiteConfig, AgentId } from '../types';
import { brainComplete } from '../brain';
import { hashId, recordDecision, todayStr } from '../store';
import { recentConceptsFor, computeLearnings, recordBriefUse } from '../memory';
import { domainOf } from '../scanner/fetcher';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT B — Creative Director
// THINKS before anything is generated: develops candidate marketing concepts,
// picks one, and writes a full creative brief that the Image Designer, Video
// Director and Copywriter all execute against — one coherent campaign.
// ─────────────────────────────────────────────────────────────────────────────

const CONCEPT_LIBRARY: { match: RegExp; concepts: { name: string; angle: string; audience: string; tone: string }[] }[] = [
  {
    match: /watch|jewel|ring|necklace|earring|accessor/i,
    concepts: [
      { name: 'Everyday Style', angle: 'An effortless upgrade to daily outfits', audience: 'Young professionals (22–35)', tone: 'confident, effortless' },
      { name: 'Minimalist Fashion', angle: 'Clean design that speaks quietly but clearly', audience: 'Design-conscious minimalists', tone: 'calm, editorial' },
      { name: 'Gift Inspiration', angle: 'A considered gift they will actually use', audience: 'Gift shoppers', tone: 'warm, thoughtful' },
      { name: 'Lifestyle', angle: 'Timekeeping woven into a well-lived day', audience: 'Lifestyle content followers', tone: 'aspirational, relaxed' },
      { name: 'Personal Expression', angle: 'The details you choose say who you are', audience: 'Self-expression shoppers', tone: 'bold, personal' },
    ],
  },
  {
    match: /bag|tote|leather|wallet|backpack|carry/i,
    concepts: [
      { name: 'Everyday Carry', angle: 'Built for the rhythm of real days', audience: 'Commuters and students', tone: 'practical, confident' },
      { name: 'Craftsmanship Story', angle: 'Materials and making worth noticing', audience: 'Quality-focused buyers', tone: 'premium, detailed' },
      { name: 'Gift Inspiration', angle: 'A gift that becomes part of their daily life', audience: 'Gift shoppers', tone: 'warm, thoughtful' },
      { name: 'Urban Lifestyle', angle: 'From morning commute to weekend plans', audience: 'Urban millennials', tone: 'dynamic, modern' },
    ],
  },
  {
    match: /home|decor|vase|furniture|kitchen|ceramic|lamp|candle|fragrance/i,
    concepts: [
      { name: 'Cozy Living', angle: 'Small changes that make a space feel like home', audience: 'Home-makers and nesters', tone: 'warm, cozy' },
      { name: 'Minimalist Spaces', angle: 'One piece, a whole mood', audience: 'Interior design enthusiasts', tone: 'clean, editorial' },
      { name: 'Handcrafted Story', angle: 'The beauty of pieces made with care', audience: 'Craft lovers', tone: 'authentic, tactile' },
      { name: 'Slow Evenings', angle: 'Winding down, done properly', audience: 'Wellness-oriented shoppers', tone: 'calm, sensory' },
      { name: 'Gift Inspiration', angle: 'A housewarming gift they will keep', audience: 'Gift shoppers', tone: 'warm, thoughtful' },
    ],
  },
  {
    match: /candle|scent|fragrance|aroma|soap|spa|wellness/i,
    concepts: [
      { name: 'Slow Evenings', angle: 'Set the mood for winding down', audience: 'Wellness-oriented shoppers', tone: 'calm, sensory' },
      { name: 'Home Ambiance', angle: 'A scent story for every room', audience: 'Home fragrance lovers', tone: 'warm, atmospheric' },
      { name: 'Everyday Rituals', angle: 'Little rituals that reset the day', audience: 'Self-care shoppers', tone: 'gentle, inviting' },
    ],
  },
];

const FALLBACK_CONCEPTS = [
  { name: 'Everyday Value', angle: 'A smart pick for everyday life', audience: 'Value-conscious shoppers', tone: 'friendly, practical' },
  { name: 'Lifestyle', angle: 'Fits naturally into how you live', audience: 'Lifestyle followers', tone: 'aspirational, relaxed' },
  { name: 'Gift Inspiration', angle: 'A gift worth giving', audience: 'Gift shoppers', tone: 'warm, thoughtful' },
  { name: 'Minimalist', angle: 'Simple, done right', audience: 'Design-conscious shoppers', tone: 'clean, confident' },
  { name: 'Personal Expression', angle: 'Make it yours', audience: 'Self-expression shoppers', tone: 'bold, personal' },
];

const STYLE_BY_CONCEPT: Record<string, string> = {
  'Minimalist Fashion': 'minimal',
  Minimalist: 'minimal',
  'Minimalist Spaces': 'clean',
  'Craftsmanship Story': 'premium',
  'Handcrafted Story': 'premium',
  'Gift Inspiration': 'lifestyle',
  Lifestyle: 'lifestyle',
  'Urban Lifestyle': 'modern',
  'Everyday Carry': 'clean',
  'Everyday Style': 'modern',
  'Everyday Value': 'clean',
  'Cozy Living': 'lifestyle',
  'Slow Evenings': 'premium',
  'Home Ambiance': 'lifestyle',
  'Everyday Rituals': 'minimal',
  'Personal Expression': 'bold',
};

/**
 * Naive but correct-enough singularization for category words in copy:
 * "Watches" → "watch", "Accessories" → "accessory", "Candles" → "candle".
 * (The old `replace(/s$/, '')` turned "watches" into "watche" — a visible copy
 * glitch in generated hooks.)
 */
export function singularizeCategory(category: string | null | undefined): string {
  if (!category) return '';
  const word = category.toLowerCase().trim();
  if (/ies$/.test(word)) return word.slice(0, -3) + 'y'; // accessories → accessory
  if (/(tches|ches|shes|xes|zzes|sses)$/.test(word)) return word.slice(0, -2); // watches → watch, glasses → glass
  if (/s$/.test(word) && !/ss$/.test(word)) return word.slice(0, -1); // candles → candle
  return word;
}

export function conceptCandidates(product: Product) {
  const pool = CONCEPT_LIBRARY.find((c) => c.match.test(`${product.name} ${product.category ?? ''} ${product.brand ?? ''}`))?.concepts ?? FALLBACK_CONCEPTS;
  return pool;
}

function pickLocalConcept(product: Product, avoid: string[], seed: string) {
  const pool = conceptCandidates(product);
  const fresh = pool.filter((c) => !avoid.includes(c.name));
  const list = fresh.length > 0 ? fresh : pool;
  const idx = parseInt(hashId(`${product.id}:${seed}`).slice(0, 4), 16) % list.length;
  return list[idx];
}

export async function creativeDirectorRun(input: {
  product: Product;
  promotionId: string;
  website: WebsiteConfig;
  seed: number;
  researchAnalysis?: string;
}): Promise<CreativeBrief> {
  const { product, promotionId, website } = input;
  const category = product.category ?? null;
  const avoid = await recentConceptsFor(category);
  const learnings = await computeLearnings();
  const local = pickLocalConcept(product, avoid, String(input.seed));

  const briefId = hashId(`${promotionId}:brief`);
  const domain = domainOf(website.ctaUrl || website.url) || website.name || 'our website';

  const localBrief: CreativeBrief = {
    id: briefId,
    promotionId,
    productId: product.id,
    concept: local.name,
    angle: local.angle,
    audience: local.audience,
    hook: `Ever noticed how the right ${singularizeCategory(product.category) || 'find'} changes everything?`,
    tone: local.tone,
    headline: product.name,
    poster: {
      styleId: STYLE_BY_CONCEPT[local.name] ?? 'modern',
      layoutNotes: `Hero product image, ${local.name.toLowerCase()} mood, one clear focal point`,
      typography: 'Bold display headline, clean sans-serif details',
      composition: 'Product hero on top 45%, headline + highlights mid, CTA band bottom',
      highlights: product.highlights.slice(0, 3),
    },
    video: {
      opening: `Open on a ${local.tone.split(',')[0]} note that matches "${local.name}".`,
      pacing: local.name === 'Personal Expression' ? 'fast, punchy cuts' : 'smooth, confident pacing',
      ctaPlacement: `Final scene end-card with "${domain}" + shop CTA`,
      style: (STYLE_BY_CONCEPT[local.name] === 'minimal' ? 'minimal' : STYLE_BY_CONCEPT[local.name] === 'premium' ? 'cinematic' : STYLE_BY_CONCEPT[local.name] === 'bold' ? 'reel' : 'slideshow') as CreativeBrief['video']['style'],
      sceneNotes: [`Establish "${local.name}" mood`, 'Hero product reveal', 'Key facts callouts', `Close on CTA to ${domain}`],
    },
    caption: {
      curiositySlant: `Open with a question about ${local.angle.toLowerCase()}`,
      productSlant: 'Lead with the product facts and listed price',
      lifestyleSlant: `Place the product inside a ${local.name.toLowerCase()} moment`,
    },
    hashtags: [`#${local.name.replace(/\s+/g, '').toLowerCase()}`, `#${(product.category ?? 'find').toLowerCase().replace(/[^a-z0-9]/g, '')}`, `#${(website.name || domain).toLowerCase().replace(/[^a-z0-9]/g, '')}`],
    whyThisConcept: `"${local.name}" fits this ${product.category ?? 'product'} because ${local.angle.toLowerCase()}. Avoiding recently used concepts: ${avoid.length ? avoid.join(', ') : 'none'}.`,
    alternativeConcepts: conceptCandidates(product)
      .filter((c) => c.name !== local.name)
      .slice(0, 3)
      .map((c) => c.name),
    source: 'local',
    createdAt: new Date().toISOString(),
  };

  // Brain upgrade: independent concept generation + brief
  try {
    const result = await brainComplete<Partial<CreativeBrief> & { conceptCandidates?: string[] }>({
      agent: 'Creative Director',
      kind: 'creative',
      goal:
        'Develop the marketing concept for today\'s product and write the creative brief. ' +
        'Consider multiple concepts, choose ONE, and make every downstream asset follow it.',
      schemaHint:
        '{ "concept": string, "angle": string, "audience": string, "hook": string, "tone": string, "headline": string, ' +
        '"poster": { "styleId": "minimal|modern|premium|lifestyle|bold|clean", "layoutNotes": string, "typography": string, "composition": string, "highlights": string[] }, ' +
        '"video": { "opening": string, "pacing": string, "ctaPlacement": string, "style": "cinematic|minimal|lifestyle|reel|slideshow", "sceneNotes": string[] }, ' +
        '"caption": { "curiositySlant": string, "productSlant": string, "lifestyleSlant": string }, ' +
        '"hashtags": string[], "whyThisConcept": string, "alternativeConcepts": string[] }',
      constraints: [
        'The headline and hooks must be faithful to the product data — no invented benefits.',
        `Highlights must be picked VERBATIM from the provided product highlights.`,
        `Avoid these recently used concepts for this category: ${avoid.join(', ') || 'none'}.`,
        learnings.hasData ? `Real performance learnings: ${learnings.summary} Preferred concepts: ${learnings.preferredConcepts.join(', ') || 'n/a'}` : 'No performance data yet.',
        `All content must drive visitors to ${website.ctaUrl || website.url}.`,
      ],
      context: {
        product: {
          name: product.name,
          category: product.category,
          brand: product.brand,
          price: product.price,
          description: product.description,
          highlights: product.highlights,
          missingFields: product.missing,
        },
        researchAnalysis: input.researchAnalysis ?? null,
        conceptIdeas: conceptCandidates(product).map((c) => c.name),
        date: todayStr(),
      },
    });

    if (result.ok && result.data && result.data.concept && result.data.poster && result.data.video) {
      const d = result.data as Partial<CreativeBrief> & { poster: Partial<CreativeBrief['poster']>; video: Partial<CreativeBrief['video']> };
      const validStyle = ['minimal', 'modern', 'premium', 'lifestyle', 'bold', 'clean'].includes(d.poster?.styleId ?? '')
        ? d.poster.styleId!
        : localBrief.poster.styleId;
      const validVideoStyle = ['cinematic', 'minimal', 'lifestyle', 'reel', 'slideshow'].includes(d.video?.style ?? '')
        ? d.video.style!
        : localBrief.video.style;
      const brief: CreativeBrief = {
        ...localBrief,
        concept: d.concept ?? localBrief.concept,
        angle: d.angle ?? localBrief.angle,
        audience: d.audience ?? localBrief.audience,
        hook: d.hook ?? localBrief.hook,
        tone: d.tone ?? localBrief.tone,
        headline: d.headline ?? localBrief.headline,
        poster: {
          styleId: validStyle,
          layoutNotes: d.poster.layoutNotes ?? localBrief.poster.layoutNotes,
          typography: d.poster.typography ?? localBrief.poster.typography,
          composition: d.poster.composition ?? localBrief.poster.composition,
          highlights: (d.poster.highlights ?? []).filter((h) => product.highlights.includes(h)).slice(0, 3).length
            ? (d.poster.highlights ?? []).filter((h) => product.highlights.includes(h)).slice(0, 3)
            : localBrief.poster.highlights,
        },
        video: {
          opening: d.video.opening ?? localBrief.video.opening,
          pacing: d.video.pacing ?? localBrief.video.pacing,
          ctaPlacement: d.video.ctaPlacement ?? localBrief.video.ctaPlacement,
          style: validVideoStyle,
          sceneNotes: d.video.sceneNotes ?? localBrief.video.sceneNotes,
        },
        caption: {
          curiositySlant: d.caption?.curiositySlant ?? localBrief.caption.curiositySlant,
          productSlant: d.caption?.productSlant ?? localBrief.caption.productSlant,
          lifestyleSlant: d.caption?.lifestyleSlant ?? localBrief.caption.lifestyleSlant,
        },
        hashtags: d.hashtags ?? localBrief.hashtags,
        whyThisConcept: d.whyThisConcept ?? localBrief.whyThisConcept,
        alternativeConcepts: d.alternativeConcepts ?? localBrief.alternativeConcepts,
        source: 'brain',
      };
      await persistBrief(brief, category);
      await logDecision('creative-director', 'Creative concept + brief', `Concept: "${brief.concept}"`, result.provider, result.model, 'brain', true, brief.whyThisConcept, promotionId);
      return brief;
    }
  } catch {
    /* brain unavailable — local brief stands */
  }

  await persistBrief(localBrief, category);
  await logDecision('creative-director', 'Creative concept + brief', `Concept: "${localBrief.concept}"`, null, null, 'local', true, localBrief.whyThisConcept, promotionId);
  return localBrief;
}

async function persistBrief(brief: CreativeBrief, category: string | null) {
  const { updateDB } = await import('../store');
  await updateDB((db) => {
    db.briefs[brief.promotionId] = brief;
    return undefined;
  });
  await recordBriefUse(brief, category);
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
  promotionId: string | null,
) {
  await recordDecision({
    agent,
    agentName: (await import('./researchAnalyst')).agentNameMap[agent],
    task,
    decision,
    provider,
    model,
    source,
    ok,
    detail: detail.slice(0, 500),
    promotionId,
  });
}
