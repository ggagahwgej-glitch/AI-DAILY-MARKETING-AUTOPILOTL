/**
 * STYLE PACK — the "training" of the in-house AI video tool.
 *
 * Distilled motion-design language from professional AI ad platforms
 * (Creatify / Higgsfield / CapCut-style editors), encoded as executable
 * rules the scene renderers obey:
 *
 *  - Higgsfield camera vocabulary: crash-zoom settle, whip pans, micro dutch
 *    tilt, continuous slow push — every shot MOVES, nothing is static.
 *  - Creatify ad structure: hook → product hero → benefit callout → offer
 *    pill → CTA payoff → loop bridge (seamless auto-replay).
 *  - CapCut rhythm law: every cut ON the 112 BPM grid, alternating
 *    transition vocabulary (never the same twice in a row), micro-shake on
 *    impacts, kinetic type that SLAMS in word-by-word with overshoot.
 *
 * Locked spec: 30.0 seconds exactly, 9:16 (1080×1920) only.
 */

export const W = 1080;
export const H = 1920;
export const FPS = 25;
export const BPM = 112;
export const BEAT = 60 / BPM; // 0.5357s

/** 56 beats = 30.0s exactly. */
export const TIMING = {
  hookBeats: 5,
  productABeats: 4,
  productBBeats: 5,
  endcardBeats: 4,
  loopBeats: 2,
  transitionSec: 0.24,
  productSlots: 5,
} as const;

export function packTotalSeconds(): number {
  const beats =
    TIMING.hookBeats +
    TIMING.productSlots * (TIMING.productABeats + TIMING.productBBeats) +
    TIMING.endcardBeats +
    TIMING.loopBeats;
  return Math.round(beats * BEAT * 100) / 100;
}

/** Deep-space gradient with a per-product accent hue (5 distinct identities). */
export const PALETTE = {
  bgDeep: '#0A0D1F',
  bgMid: '#141A3C',
  bgHigh: '#1E2650',
  text: '#FFFFFF',
  subText: 'rgba(255,255,255,0.74)',
  glassFill: 'rgba(255,255,255,0.10)',
  glassBorder: 'rgba(255,255,255,0.22)',
  pillFill: 'rgba(10,13,31,0.78)',
} as const;

export const ACCENTS = ['#FFB020', '#FF5D5D', '#4ECDC4', '#A78BFA', '#34D399'] as const;
export function accentFor(productIndex: number): string {
  return ACCENTS[productIndex % ACCENTS.length];
}

/** Typography — Anton (condensed display) + Poppins (body), auto-registered. */
export const TYPE = {
  display: 'Anton',
  body: 'Poppins',
  hookSize: 158,
  nameSize: 82,
  highlightSize: 44,
  badgeSize: 46,
  endSize: 176,
  subSize: 38,
  chipSize: 30,
} as const;

/** Motion laws (seconds). */
export const MOTION = {
  slamSec: 0.42, // word slam
  wordStagger: 0.075,
  badgePopSec: 0.55,
  punchSec: 0.5, // scene-entry camera punch settle
  sweepSec: 1.1, // light sweep across the product card
  floatAmp: 9, // px card float
  floatPeriod: 4.2,
  microShakeAmp: 6, // px impact shake
  pushIn: 0.055, // continuous camera push per scene (fractional)
} as const;

/** Transition vocabulary — scheduled to alternate, never repeating back-to-back. */
export type TransitionKind = 'whip' | 'zoomPunch' | 'slideUp' | 'glitch';
export const TRANSITIONS: TransitionKind[] = ['zoomPunch', 'whip', 'slideUp', 'glitch', 'whip', 'zoomPunch', 'slideUp', 'whip', 'glitch', 'zoomPunch', 'whip', 'slideUp', 'whip'];
export function transitionFor(sceneIndex: number): TransitionKind {
  return TRANSITIONS[sceneIndex % TRANSITIONS.length];
}

/** Safe zones — phone UI eats the top and bottom (CapCut 9:16 law). */
export const SAFE = {
  top: 270,
  bottom: 1580, // text must END above this
  side: 72,
} as const;
