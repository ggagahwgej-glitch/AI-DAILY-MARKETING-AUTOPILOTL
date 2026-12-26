import type { VideoBlueprint } from '../types';

/**
 * VOICE-DRIVEN SYNC PLANNER — the single source of truth for video timing.
 *
 * THE BUG THIS FIXES: scenes used to have FIXED durations from a blueprint
 * share-table, and ONE whole-script voiceover file was mixed at t=0 (+200ms).
 * Spoken sentences have real, variable lengths (a product name takes 1.5s,
 * an intro sentence takes 5s), so the voice raced ahead of the pictures on
 * some lines and lagged behind on others, drift growing with every scene.
 * `-shortest` then truncated long voiceovers or left silent tails.
 *
 * THE FIX: generate the voiceover PER SCENE LINE, measure each line's real
 * duration, and let the PICTURE obey the voice:
 *   sceneDuration = voiceOffset + Σ(line durations + gap) + tailPad
 * snapped UP to the frame grid so every cut is frame-exact. The matching
 * voice segment is then placed at exactly `sceneStart + voiceOffset` in the
 * final mix (see assemble.ts), so a product's name is spoken while THAT
 * product is on screen — every time, by construction, not by luck.
 *
 * Music/SFX in the daily pack consume this same plan (same pure function,
 * same inputs) so beat hits stay glued to the cuts.
 */

export const SYNC_FPS = 25;
/** Silence before the first word — the hook visual gets a beat to land. */
export const VOICE_LEAD_IN_SEC = 0.2;
/** Motion-engine transition length (6 frames @25fps) baked into each scene
 *  clip's head — speech for a scene starts once its transition has settled,
 *  so words never talk over the PREVIOUS picture. */
export const TRANSITION_FRAMES = 6;
export const TRANSITION_SEC = TRANSITION_FRAMES / SYNC_FPS; // 0.24
/** Breathing room between two lines spoken inside one scene. */
export const INTRA_SCENE_GAP_SEC = 0.15;
/** Hold time AFTER the last word of a scene before the cut. */
export const SCENE_TAIL_PAD_SEC = 0.35;
/** A voiced scene never flashes by unreadably, even for a 1-word line. */
export const MIN_VOICED_SCENE_SEC = 2.0;
/** CTA end-card minimum when it carries the closing line. */
export const MIN_VOICED_ENDCARD_SEC = 2.4;

export function snapUpToFrame(sec: number, fps: number = SYNC_FPS): number {
  // Epsilon guard: float sums like 2.0+3.4+2.0+2.4 = 9.8000000004 must not
  // snap up an extra frame (the plan must stay identical wherever computed).
  return Math.ceil(sec * fps - 1e-6) / fps;
}

export function voiceOffsetForScene(sceneIndex: number): number {
  return sceneIndex === 0 ? VOICE_LEAD_IN_SEC : TRANSITION_SEC;
}

export interface SegmentDurationInput {
  /** Scene this line belongs to. `sceneCount` (== scenes.length) = end card. */
  sceneIndex: number;
  durationSec: number;
}

export interface PlannedSegment {
  sceneIndex: number;
  durationSec: number;
  /** Global time (s) at which this segment's first word plays. */
  startSec: number;
}

export interface SceneTiming {
  index: number;
  startSec: number;
  durationSec: number;
  /** Global speech-start for this scene's first line (null = silent scene). */
  speechStartSec: number | null;
}

export interface VoiceSyncPlan {
  /** Per-blueprint-scene timings, in order. */
  scenes: SceneTiming[];
  /** End-card timing (the assembler's own CTA card after the last scene). */
  endCard: SceneTiming;
  segments: PlannedSegment[];
  totalSec: number;
  /** 'per-line' = picture derived from measured speech (exact sync).
   *  'fixed'    = no voice segments; blueprint durations used as-is.
   *  'rescaled' = one legacy single-file voiceover; scene durations scaled
   *               proportionally so the voice fits the video (best possible
   *               without per-line audio — see planRescaledSingleVoice). */
  mode: 'per-line' | 'fixed' | 'rescaled';
  scaleFactor: number;
}

/**
 * Plan scene durations from MEASURED per-line voice durations.
 * `fallbackDurations` = blueprint scene durations (used for silent scenes and
 * as the end-card fallback). Pure & deterministic — the pack's music plan and
 * the assembler must (and do) reach identical numbers from identical inputs.
 */
export function planVoiceSync(input: {
  fallbackDurations: number[];
  endCardFallbackSec: number;
  segments: SegmentDurationInput[];
}): VoiceSyncPlan {
  const sceneCount = input.fallbackDurations.length;
  const byScene = new Map<number, SegmentDurationInput[]>();
  for (const seg of input.segments) {
    if (!seg || !Number.isFinite(seg.durationSec) || seg.durationSec <= 0) continue;
    if (seg.sceneIndex < 0 || seg.sceneIndex > sceneCount) continue;
    const list = byScene.get(seg.sceneIndex) ?? [];
    list.push(seg);
    byScene.set(seg.sceneIndex, list);
  }

  const durationFor = (index: number, fallback: number, minVoiced: number): number => {
    const segs = byScene.get(index);
    if (!segs || segs.length === 0) return snapUpToFrame(Math.max(0.5, fallback));
    const speech = segs.reduce((a, s) => a + s.durationSec, 0) + INTRA_SCENE_GAP_SEC * (segs.length - 1);
    const voiced = voiceOffsetForScene(index) + speech + SCENE_TAIL_PAD_SEC;
    return snapUpToFrame(Math.max(minVoiced, voiced));
  };

  const scenes: SceneTiming[] = [];
  let cursor = 0;
  for (let i = 0; i < sceneCount; i++) {
    const durationSec = durationFor(i, input.fallbackDurations[i], MIN_VOICED_SCENE_SEC);
    const hasSpeech = byScene.has(i);
    scenes.push({
      index: i,
      startSec: cursor,
      durationSec,
      speechStartSec: hasSpeech ? cursor + voiceOffsetForScene(i) : null,
    });
    cursor += durationSec;
  }

  const endCardSec = durationFor(sceneCount, input.endCardFallbackSec, MIN_VOICED_ENDCARD_SEC);
  const endCard: SceneTiming = {
    index: sceneCount,
    startSec: cursor,
    durationSec: endCardSec,
    speechStartSec: byScene.has(sceneCount) ? cursor + voiceOffsetForScene(sceneCount) : null,
  };
  cursor += endCardSec;

  // Global start of every segment: scene speech-start, then lines back-to-back.
  const segments: PlannedSegment[] = [];
  const allTimings = [...scenes, endCard];
  for (const seg of input.segments) {
    const timing = allTimings[seg.sceneIndex];
    if (!timing || timing.speechStartSec === null) continue;
    const priorInScene = segments.filter((s) => s.sceneIndex === seg.sceneIndex);
    const extraGap = INTRA_SCENE_GAP_SEC * priorInScene.length;
    const priorDur = priorInScene.reduce((a, s) => a + s.durationSec, 0);
    segments.push({
      sceneIndex: seg.sceneIndex,
      durationSec: seg.durationSec,
      startSec: timing.speechStartSec + priorDur + extraGap,
    });
  }
  segments.sort((a, b) => a.startSec - b.startSec);

  return {
    scenes,
    endCard,
    segments,
    totalSec: snapUpToFrame(cursor),
    mode: input.segments.length > 0 ? 'per-line' : 'fixed',
    scaleFactor: 1,
  };
}

/**
 * Legacy path — ONE whole-script voiceover file (manual upload, or a voice
 * generated before per-line synthesis existed). We cannot know word timings
 * inside a single file, so the honest best fit: scale every scene (and the
 * end card) by ONE factor so the video length equals the voice length +
 * lead-in/out. Lines then land at the same RELATIVE position in the video as
 * in the recording — no truncation, no long silent tail, no runaway drift.
 * The factor is clamped so scenes stay watchable.
 */
export function planRescaledSingleVoice(input: {
  fallbackDurations: number[];
  endCardFallbackSec: number;
  voiceDurationSec: number;
}): VoiceSyncPlan {
  const fallbackTotal =
    input.fallbackDurations.reduce((a, d) => a + Math.max(0.5, d), 0) + input.endCardFallbackSec;
  const target = VOICE_LEAD_IN_SEC + Math.max(0.5, input.voiceDurationSec) + SCENE_TAIL_PAD_SEC;
  const rawScale = fallbackTotal > 0 ? target / fallbackTotal : 1;
  const scale = Math.min(1.8, Math.max(0.6, rawScale));

  const scaleDur = (d: number) => snapUpToFrame(Math.max(1.2, Math.max(0.5, d) * scale));
  const scenes: SceneTiming[] = [];
  let cursor = 0;
  input.fallbackDurations.forEach((d, i) => {
    const durationSec = scaleDur(d);
    scenes.push({
      index: i,
      startSec: cursor,
      durationSec,
      speechStartSec: i === 0 ? VOICE_LEAD_IN_SEC : null,
    });
    cursor += durationSec;
  });
  const endCardSec = scaleDur(input.endCardFallbackSec);
  const endCard: SceneTiming = {
    index: input.fallbackDurations.length,
    startSec: cursor,
    durationSec: endCardSec,
    speechStartSec: null,
  };
  cursor += endCardSec;
  return { scenes, endCard, segments: [], totalSec: snapUpToFrame(cursor), mode: 'rescaled', scaleFactor: scale };
}

/** The spoken lines a blueprint wants, in scene order (end card last). */
export function voiceLinesForBlueprint(
  blueprint: Pick<VideoBlueprint, 'scenes' | 'endCardVoiceText'>,
): Array<{ sceneIndex: number; text: string }> {
  const lines: Array<{ sceneIndex: number; text: string }> = [];
  blueprint.scenes.forEach((sc, i) => {
    const text = (sc.voiceText ?? '').trim();
    if (text) lines.push({ sceneIndex: i, text });
  });
  const endText = (blueprint.endCardVoiceText ?? '').trim();
  if (endText) lines.push({ sceneIndex: blueprint.scenes.length, text: endText });
  return lines;
}

/**
 * Split a free-form script (legacy single-file flow / custom Voice Studio
 * text) into speakable lines, one per sentence. Keeps ~everything TTS reads
 * naturally; abbreviations like "Rs." are an accepted edge case.
 */
export function splitScriptIntoLines(script: string): string[] {
  const parts = script.match(/[^.!?।\n]+(?:[.!?।]+["”']?|$)/g) ?? [];
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

export function ensureSentence(text: string): string {
  const t = text.replace(/[…]+$/, '').trim();
  if (!t) return t;
  return /[.!?।]$/.test(t) ? t : `${t}.`;
}

/** Parse `Duration: HH:MM:SS.xx` out of ffmpeg -i stderr. null when absent. */
export function parseFfmpegDuration(stderr: string): number | null {
  const m = stderr.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!m) return null;
  const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}
