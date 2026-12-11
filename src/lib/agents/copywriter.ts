import type { CaptionVariant, CreativeBrief, Product, PlatformCaption, WebsiteConfig } from '../types';
import { brainComplete } from '../brain';
import { recordDecision } from '../store';
import { generateCaptions, adaptToPlatform, composeCaptions } from '../captions/generator';
import { agentNameMap } from './researchAnalyst';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT C — Copywriter
// Writes hooks, captions, headlines, hashtags, highlights and the video script
// — all aligned with the Creative Director's brief. Never invents product
// facts; every claim traces to the scanned product data. Uses the text
// provider chain (brain models) with the deterministic local composer as the
// guaranteed fallback.
// ─────────────────────────────────────────────────────────────────────────────

export interface CopyOutput {
  captions: CaptionVariant[];
  headline: string;
  hashtags: string[];
  videoScript: string;
  platformVariants: Record<string, PlatformCaption>;
  source: 'brain' | 'local';
  attempts: { provider: string; ok: boolean; message: string }[];
}

export async function copywriterRun(input: {
  product: Product;
  brief: CreativeBrief;
  website: WebsiteConfig;
  tone: string;
  platforms: string[];
}): Promise<CopyOutput> {
  const { product, brief, website, tone, platforms } = input;

  // Production engine: provider-chain generation (falls back to the local
  // deterministic composer inside generateCaptions).
  const gen = await generateCaptions(product, website, tone);
  const captions = gen.variants.map((c) => ({
    ...c,
    caption: brief.hook ? `${brief.hook}\n\n${c.caption}` : c.caption,
    hashtags: [...new Set([...(brief.hashtags ?? []), ...c.hashtags])].slice(0, 8),
  }));

  const platformVariants: Record<string, PlatformCaption> = {};
  for (const p of platforms) {
    platformVariants[p] = adaptToPlatform(captions[0], p, website);
  }

  const usedBrain = !!gen.provider && !/template composer|local/i.test(gen.provider);
  const out: CopyOutput = {
    captions,
    headline: brief.headline || product.name,
    hashtags: captions[0]?.hashtags ?? brief.hashtags,
    videoScript: briefVideoScript(product, website, brief),
    platformVariants,
    source: usedBrain ? 'brain' : 'local',
    attempts: gen.attempts,
  };

  await log('copywriter', `Wrote ${out.captions.length} caption variants + video script`, gen.provider, out.source, true);
  return out;
}

/** Brief-aligned voiceover script built strictly from verified product data. */
export function briefVideoScript(product: Product, website: WebsiteConfig, brief: CreativeBrief): string {
  const site = website.name || 'our website';
  const price = product.price?.value ? ` Listed at ${product.price.value}${product.price.currency ? ' ' + product.price.currency : ''}.` : '';
  const h1 = product.highlights[0] ? ` ${product.highlights[0]}.` : '';
  return (
    `${brief.hook} ${product.name}.${price}${h1} ` +
    `${brief.angle} Find it on ${site} — link below.`
  );
}

async function log(agent: 'copywriter', task: string, provider: string | null, source: 'brain' | 'local', ok: boolean) {
  await recordDecision({
    agent,
    agentName: agentNameMap[agent],
    task,
    decision: task,
    provider,
    model: null,
    source,
    ok,
    detail: 'Copy constrained to verified product data',
    promotionId: null,
  });
}

export { composeCaptions };
export type { CaptionVariant };
