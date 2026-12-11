import type { Product, VideoBlueprint } from '../types';

// ─────────────────────────────────────────────────────────────────────────────
// Video generation — FREE/LOCAL ONLY.
//
// There is NO reliable free text/image-to-video API; every generative video
// API is credit/paid based. The paid providers (Google Veo, PixVerse, Kling,
// Vidu, Runway) were REMOVED entirely per product decision — the permanent
// local FFmpeg engine (src/lib/video/assemble.ts) produces every daily video:
// Ken Burns motion over real product images + designed posters, animated text,
// transitions, voiceover mix, subtitles, music and a CTA end card. Free,
// offline, watermark-free.
// ─────────────────────────────────────────────────────────────────────────────

export interface VideoGenOutput {
  videoUrl?: string;
  note: string;
}

/** Scene-by-scene video prompt (kept for the manual generation path: paste into any free tool of your choice). */
export function promptFor(blueprint: VideoBlueprint, product: Product): string {
  return [
    `Create a ${blueprint.totalDurationSec}-second vertical 9:16 promotional video for the product "${product.name}".`,
    `CRITICAL: the product must look EXACTLY like the reference product image supplied by the user. Do not redesign, recolor or morph it.`,
    ...blueprint.scenes.map(
      (s) => `Scene ${s.id} (${s.durationSec}s): ${s.videoPrompt} Text overlay: "${s.textOverlay}". Transition: ${s.transition}.`,
    ),
  ].join('\n');
}
