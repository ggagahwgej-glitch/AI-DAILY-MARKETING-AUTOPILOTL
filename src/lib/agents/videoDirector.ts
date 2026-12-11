import type { CreativeBrief, Product, VideoBlueprint, VideoSettings, WebsiteConfig } from '../types';
import { buildBlueprint } from '../video/blueprint';
import { recordDecision } from '../store';
import { agentNameMap } from './researchAnalyst';

// ─────────────────────────────────────────────────────────────────────────────
// AGENT E — Video Director
// Directs the video scene-by-scene: camera angles, lighting, transitions,
// visual prompts (for generative tools), text overlays and timing — following
// the Creative Director's brief so the video matches the whole campaign.
// ─────────────────────────────────────────────────────────────────────────────

export interface VideoDirectionOutput {
  blueprint: VideoBlueprint;
  directionNotes: string;
  source: 'engine';
}

export async function videoDirectorRun(input: {
  product: Product;
  brief: CreativeBrief;
  website: WebsiteConfig;
  settings: VideoSettings;
}): Promise<VideoDirectionOutput> {
  const { product, brief, website, settings } = input;
  const blueprint = buildBlueprint(product, website, brief.video.style, settings.durationSec, brief);

  const directionNotes =
    `Concept "${brief.concept}": ${brief.video.opening} Pacing: ${brief.video.pacing}. ` +
    `Each scene carries a camera direction, lighting plan and visual prompt; text overlays use only verified product data. ` +
    `CTA placement: ${brief.video.ctaPlacement}.`;

  await recordDecision({
    agent: 'video-director',
    agentName: agentNameMap['video-director'],
    task: `Directed ${blueprint.scenes.length}-scene video (${blueprint.style})`,
    decision: directionNotes.slice(0, 200),
    provider: 'Video Director (engine)',
    model: null,
    source: 'engine',
    ok: true,
    detail: `Duration ${blueprint.totalDurationSec}s · ${blueprint.resolution} (${blueprint.aspect}) · transitions + text overlays planned`,
    promotionId: brief.promotionId,
  });

  return { blueprint, directionNotes, source: 'engine' };
}
