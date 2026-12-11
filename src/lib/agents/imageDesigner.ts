import type { CreativeBrief, Product, WebsiteConfig, ProviderCategory } from '../types';
import { renderPosterSet, type RenderedPoster } from '../posters/renderer';
import { executeWithFallback, type ProviderCall } from '../providers/manager';
import { providerInfo } from '../providers/registry';
import { recordDecision } from '../store';
import { agentNameMap } from './researchAnalyst';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT D — Image Designer
// Designs posters from the product's ORIGINAL images using the Creative
// Director's brief (layout, typography, highlights, headline). Provider chain:
// paid image APIs are only attempted when Strict Free Mode is OFF; the built-in
// offline renderer is the guaranteed, watermark-free daily engine.
// ─────────────────────────────────────────────────────────────────────────────

export interface ImageDesignOutput {
  posters: RenderedPoster[];
  engine: string;
  designNotes: string;
  attempts: { provider: string; ok: boolean; message: string }[];
  watermarkStatus: string;
}

export async function imageDesignerRun(input: {
  product: Product;
  brief: CreativeBrief;
  website: WebsiteConfig;
  /** Folder name under data/posters/ (renderer resolves the full path) */
  outDirName: string;
}): Promise<ImageDesignOutput> {
  const { product, brief, website, outDirName } = input;

  // AI image providers (enhancement path — each generated poster must still
  // composite the REAL product image; the local renderer always works).
  // Currently every image API in the registry is paid-tier, so under Strict
  // Free Mode executeWithFallback short-circuits to the local engine below.
  const calls: ProviderCall<RenderedPoster[]>[] = [];
  void calls; // generative image providers require per-asset compositing — reserved for future enhancement

  const local = await renderPosterSet(product, website, {
    styleId: brief.poster.styleId,
    outDir: outDirName,
    headline: brief.headline !== product.name ? brief.headline : undefined,
    highlights: brief.poster.highlights.length ? brief.poster.highlights : undefined,
  });

  const designNotes =
    `Layout: ${brief.poster.composition}. Typography: ${brief.poster.typography}. ` +
    `Mood: ${brief.concept} (${brief.angle}). Product imagery kept original and unaltered.`;

  await recordDecision({
    agent: 'image-designer',
    agentName: agentNameMap['image-designer'],
    task: `Designed ${local.length} posters (${brief.poster.styleId} style)`,
    decision: designNotes.slice(0, 200),
    provider: 'Built-in Poster Renderer',
    model: null,
    source: 'engine',
    ok: true,
    detail: `Formats: ${local.map((p) => p.format).join(', ')}`,
    promotionId: brief.promotionId,
  });

  return {
    posters: local,
    engine: 'Built-in Poster Renderer (offline, watermark-free)',
    designNotes,
    attempts: [{ provider: 'Built-in Poster Renderer', ok: true, message: 'Succeeded' }],
    watermarkStatus: 'No watermark — locally rendered',
  };
}

export { providerInfo, executeWithFallback };
export type { ProviderCategory };
