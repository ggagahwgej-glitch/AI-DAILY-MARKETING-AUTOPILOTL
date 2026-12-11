import type { CreativeBrief, Product, WebsiteConfig } from '../types';
import { renderPosterSet, type RenderedPoster } from '../posters/renderer';
import { executeWithFallback, type ProviderCall } from '../providers/manager';
import { IMAGE_RUNNERS, type ImageGenOutput } from '../providers/image';
import { providerInfo } from '../providers/registry';
import { recordDecision, recordUsage } from '../store';
import { agentNameMap } from './researchAnalyst';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT D — Image Designer
// Designs posters from the product's ORIGINAL images using the Creative
// Director's brief (layout, typography, highlights, headline). Provider chain:
// Google Imagen → Ideogram → Adobe Firefly generate an AI BACKDROP only — the
// real product photo is always composited on top unchanged. STRICT FREE MODE
// blocks the paid APIs (they are all credit-based) and the built-in offline
// renderer is the guaranteed, watermark-free daily engine.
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
  const attempts: { provider: string; ok: boolean; message: string }[] = [];

  // ── Enhancement path: AI-generated backdrop via the image provider chain ──
  const backgroundPrompt =
    `Abstract lifestyle backdrop for a social media product poster. Theme: ${brief.concept} — ${brief.angle}. ` +
    `Mood: ${brief.tone}. Soft depth, premium editorial lighting, generous negative space in the center for a product photo. ` +
    `NO products, NO people faces in focus, NO text, NO letters, NO logos, NO watermarks.`;
  const calls: ProviderCall<ImageGenOutput>[] = IMAGE_RUNNERS.map((r) => ({
    info: providerInfo(r.id)!,
    run: () => r.run(backgroundPrompt, '1:1'),
  }));

  let backgroundBuffer: Buffer | undefined;
  let backgroundNote = '';
  let watermarkNote = 'No watermark — locally rendered';
  const gen = await executeWithFallback('image', calls);
  attempts.push(...gen.attempts);
  if (gen.ok && gen.value) {
    backgroundBuffer = gen.value.image;
    backgroundNote = `AI backdrop by ${gen.value.note} (product photo composited unchanged on top)`;
    watermarkNote = gen.value.watermarkNote;
  } else if (gen.strictFreeMode) {
    attempts.push({ provider: 'AI backdrops', ok: false, message: 'Skipped — Strict Free Mode blocks credit-based image APIs; using the built-in offline renderer' });
  }

  // ── Guaranteed engine: built-in renderer (4 formats × brief direction) ────
  const local = await renderPosterSet(product, website, {
    styleId: brief.poster.styleId,
    outDir: outDirName,
    headline: brief.headline !== product.name ? brief.headline : undefined,
    highlights: brief.poster.highlights.length ? brief.poster.highlights : undefined,
    backgroundBuffer,
  });
  attempts.push({ provider: 'Built-in Poster Renderer', ok: true, message: backgroundBuffer ? 'Composited over AI backdrop' : 'Rendered with style backgrounds' });
  await recordUsage('manual-poster');

  const designNotes =
    `Layout: ${brief.poster.composition}. Typography: ${brief.poster.typography}. ` +
    `Mood: ${brief.concept} (${brief.angle}). ${backgroundNote || 'Style backgrounds (offline)'}. ` +
    `Product imagery kept original and unaltered.`;

  await recordDecision({
    agent: 'image-designer',
    agentName: agentNameMap['image-designer'],
    task: `Designed ${local.length} posters (${brief.poster.styleId} style)`,
    decision: designNotes.slice(0, 200),
    provider: backgroundBuffer ? 'Image API + Built-in Poster Renderer' : 'Built-in Poster Renderer',
    model: null,
    source: backgroundBuffer ? 'brain' : 'engine',
    ok: true,
    detail: `Formats: ${local.map((p) => p.format).join(', ')}`,
    promotionId: brief.promotionId,
  });

  return {
    posters: local,
    engine: backgroundBuffer ? `AI backdrop (${gen.provider}) + Built-in Poster Renderer` : 'Built-in Poster Renderer (offline, watermark-free)',
    designNotes,
    attempts,
    watermarkStatus: watermarkNote,
  };
}
