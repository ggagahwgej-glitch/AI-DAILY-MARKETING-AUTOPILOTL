import type { SKRSContext2D, Image } from '@napi-rs/canvas';
import { clamp, lerp, easeOutExpo, easeOutQuint, easeInOutCubic, shake, seg, smoothstep } from './easing';
import { PALETTE, TYPE, MOTION, SAFE, W, H, type TransitionKind } from './stylePack';
import {
  gradientWash,
  grain,
  vignette,
  bokeh,
  lightSweep,
  productCard,
  slamText,
  highlightLine,
  badgePill,
  calloutPanel,
  ctaUnderline,
  brandChip,
  fitDisplay,
  wrapWords,
  fillStarText,
  hexA,
  roundRectPath,
  type Box,
} from './draw';
import { displayFont, bodyFont } from './fonts';

export interface MotionSceneSpec {
  kind: 'hook' | 'productA' | 'productB' | 'endcard' | 'loop';
  durationSec: number;
  /** Big display line (product name / "Today's 5 Finds" / "Shop Now"). */
  title: string;
  /** Gold highlight sub-line (hook/loop + productA can carry one). */
  sub?: string;
  /** "★ 4.8 • ₹999" pill. */
  badge?: string;
  /** Benefit callout lines (productB). */
  callouts?: string[];
  images: (Image | null)[];
  accent: string;
  brand: string;
  /** Global clock offset (for continuous background drift across scenes). */
  clock: number;
}

/** Draw ONE frame of a scene at local time t (seconds into the scene). */
export function renderSceneFrame(ctx: SKRSContext2D, spec: MotionSceneSpec, t: number, frame: number): void {
  const T = spec.clock + t;
  const dur = spec.durationSec;

  gradientWash(ctx, T, spec.accent);
  bokeh(ctx, T, spec.accent, spec.kind === 'productB' ? 9 : 12);

  // Camera micro-shake on scene entry (impact feel).
  const sx = shake(t, 0, MOTION.microShakeAmp * 0.6);
  const sy = shake(t, 0, MOTION.microShakeAmp);
  ctx.save();
  ctx.translate(sx, sy);

  switch (spec.kind) {
    case 'hook':
    case 'loop':
      drawHook(ctx, spec, t, dur);
      break;
    case 'productA':
      drawProductA(ctx, spec, t, dur);
      break;
    case 'productB':
      drawProductB(ctx, spec, t, dur);
      break;
    case 'endcard':
      drawEndcard(ctx, spec, t, dur);
      break;
  }
  ctx.restore();

  vignette(ctx);
  grain(ctx, frame);
  brandChip(ctx, spec.brand, spec.accent);
}

function cardBox(): Box {
  return { x: SAFE.side + 18, y: SAFE.top + 318, w: W - (SAFE.side + 18) * 2, h: 1000, r: 44 };
}

function drawHook(ctx: SKRSContext2D, spec: MotionSceneSpec, t: number, dur: number): void {
  const fast = spec.kind === 'loop';
  const img = spec.images[0] ?? null;

  // Product card SLAMS in (scale overshoot) then floats.
  const box = cardBox();
  const u = seg(t, 0, fast ? 0.32 : MOTION.punchSec);
  const slam = easeOutExpo(u);
  const scale = lerp(1.22, 1, slam);
  const floatLift = Math.sin((T(spec, t) * Math.PI * 2) / MOTION.floatPeriod) * MOTION.floatAmp;
  ctx.save();
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
  ctx.scale(scale, scale);
  ctx.translate(-(box.x + box.w / 2), -(box.y + box.h / 2));
  productCard(ctx, img, box, { tilt: Math.sin(t * 0.9) * 0.012, lift: floatLift, accent: spec.accent });
  lightSweep(ctx, seg(t, fast ? 0.12 : 0.34, MOTION.sweepSec), box);
  ctx.restore();

  // Headline SLAMS word-by-word over the top area.
  const { size, lines } = fitDisplay(spec.title, W - SAFE.side * 2, TYPE.hookSize, 2);
  slamText(ctx, lines, W / 2, SAFE.top - 30, size, t, fast ? 0.1 : 0.16);

  if (spec.sub) {
    highlightLine(ctx, spec.sub, W / 2, SAFE.bottom - 172, TYPE.subSize, t, fast ? 0.24 : 0.52, spec.accent);
  }
}

function drawProductA(ctx: SKRSContext2D, spec: MotionSceneSpec, t: number, dur: number): void {
  const img = spec.images[0] ?? null;
  // Zones: name TOP (never over the photo) → card → badge BELOW on dark bg.
  const box: Box = { x: SAFE.side + 18, y: 560, w: W - (SAFE.side + 18) * 2, h: 790, r: 44 };

  // Whip-in camera: card enters from right with a settle overshoot.
  const u = seg(t, 0, MOTION.punchSec);
  const e = easeOutExpo(u);
  const enterX = lerp(120, 0, e);
  const push = 1 + MOTION.pushIn * (t / dur); // continuous slow push-in
  const floatLift = Math.sin((T(spec, t) * Math.PI * 2) / MOTION.floatPeriod) * MOTION.floatAmp;

  // Name slams FIRST, top zone.
  const { size, lines } = fitDisplay(spec.title, W - SAFE.side * 2, TYPE.nameSize, 2);
  slamText(ctx, lines, W / 2, SAFE.top + 36, size, t, 0.12);

  ctx.save();
  ctx.translate(enterX, 0);
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
  ctx.scale(push, push);
  ctx.translate(-(box.x + box.w / 2), -(box.y + box.h / 2));
  productCard(ctx, img, box, { tilt: lerp(0.035, 0.012, e), lift: floatLift, accent: spec.accent });
  lightSweep(ctx, seg(t, 0.22, MOTION.sweepSec), box);
  ctx.restore();

  // Price/rating sticker pops with spring — BELOW the card, dark bg, full contrast.
  if (spec.badge) badgePill(ctx, spec.badge, W / 2, 1478, t, 0.42, spec.accent);
}

function drawProductB(ctx: SKRSContext2D, spec: MotionSceneSpec, t: number, dur: number): void {
  const img = spec.images[1] ?? spec.images[0] ?? null;
  // Zones: name top → card → callout panel → badge (no overlaps).
  const box: Box = { x: SAFE.side + 18, y: 430, w: W - (SAFE.side + 18) * 2, h: 770, r: 44 };

  // Crash-zoom settle (Higgsfield signature).
  const u = seg(t, 0, 0.46);
  const z = lerp(1.14, 1, easeOutQuint(u));
  const push = 1 + MOTION.pushIn * 1.25 * (t / dur);
  const floatLift = Math.sin((T(spec, t) * Math.PI * 2) / MOTION.floatPeriod) * MOTION.floatAmp;

  // Small product name above the card.
  if (spec.title) {
    const { size, lines } = fitDisplay(spec.title, W - SAFE.side * 2 - 60, 54, 2);
    slamText(ctx, lines, W / 2, SAFE.top + 14, size, t, 0.06);
  }

  ctx.save();
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
  ctx.scale(z * push, z * push);
  ctx.translate(-(box.x + box.w / 2), -(box.y + box.h / 2));
  productCard(ctx, img, box, { tilt: Math.sin(t * 0.7 + 1) * 0.012, lift: floatLift, accent: spec.accent });
  lightSweep(ctx, seg(t, 0.3, MOTION.sweepSec), box);
  ctx.restore();

  // Benefit callouts in a glass panel.
  if (spec.callouts && spec.callouts.length) {
    calloutPanel(ctx, spec.callouts, W / 2, 1238, TYPE.highlightSize, t, 0.2, spec.accent);
  }
  if (spec.badge) badgePill(ctx, spec.badge, W / 2, 1532, t, 0.5, spec.accent);
}

function drawEndcard(ctx: SKRSContext2D, spec: MotionSceneSpec, t: number, dur: number): void {
  // Pulse rings behind CTA.
  const cx = W / 2;
  const cy = 980;
  for (let i = 0; i < 3; i++) {
    const u = ((t * 0.7 + i * 0.33) % 1);
    const r = 220 + u * 420;
    ctx.save();
    ctx.globalAlpha = (1 - u) * 0.32;
    ctx.strokeStyle = spec.accent;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // "SHOP NOW" — slams, then breathes.
  const u = seg(t, 0, MOTION.slamSec);
  const breathe = 1 + Math.sin(t * 2.2) * 0.012;
  const sc = lerp(1.35, 1, easeOutExpo(u)) * breathe;
  ctx.save();
  ctx.translate(cx, 880);
  ctx.scale(sc, sc);
  ctx.font = displayFont(TYPE.endSize);
  ctx.fillStyle = PALETTE.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.title.toUpperCase(), 0, 0);
  ctx.restore();

  ctaUnderline(ctx, cx, 1032, 620, seg(t, 0.24, 0.5), spec.accent);

  if (spec.sub) {
    ctx.save();
    ctx.globalAlpha = clamp((t - 0.36) / 0.4, 0, 1);
    ctx.font = bodyFont(TYPE.subSize + 6, 600);
    ctx.fillStyle = PALETTE.subText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fillStarText(ctx, spec.sub, cx, 1140, PALETTE.subText);
    ctx.restore();
  }
  if (spec.badge) badgePill(ctx, spec.badge, cx, 1300, t, 0.5, spec.accent);
}

// helper: global-ish clock for float phase continuity
function T(spec: MotionSceneSpec, t: number): number {
  return spec.clock + t;
}

/* ── Transition compositor ─────────────────────────────────────────────── */

/**
 * Composite prev→next over u∈[0,1]. Both canvases already hold their frame.
 * Vocabulary: whip (directional smear), zoomPunch (scale+flash), slideUp
 * (mask reveal), glitch (band displacement + chroma split).
 */
export function compositeTransition(
  out: SKRSContext2D,
  prev: (ctx: SKRSContext2D) => void,
  next: (ctx: SKRSContext2D) => void,
  kind: TransitionKind,
  u: number,
): void {
  out.fillStyle = '#000';
  out.fillRect(0, 0, W, H);
  const e = easeInOutCubic(u);

  const smear = (src: (c: SKRSContext2D) => void, dx: number, alpha: number) => {
    for (let g = -1; g <= 1; g++) {
      out.save();
      out.globalAlpha = alpha * (g === 0 ? 1 : 0.32);
      out.translate(dx + g * 26, 0);
      src(out);
      out.restore();
    }
  };

  switch (kind) {
    case 'whip': {
      smear(prev, -760 * e, 1 - u * 0.85);
      smear(next, 760 * (1 - e), clamp(u * 1.35, 0, 1));
      break;
    }
    case 'zoomPunch': {
      out.save();
      out.globalAlpha = 1 - u;
      out.translate(W / 2, H / 2);
      out.scale(1 + 0.3 * e, 1 + 0.3 * e);
      out.translate(-W / 2, -H / 2);
      prev(out);
      out.restore();
      out.save();
      out.globalAlpha = clamp(u * 1.4, 0, 1);
      out.translate(W / 2, H / 2);
      out.scale(1 + 0.2 * (1 - e), 1 + 0.2 * (1 - e));
      out.translate(-W / 2, -H / 2);
      next(out);
      out.restore();
      out.save();
      out.globalAlpha = Math.sin(Math.PI * u) * 0.55;
      out.fillStyle = '#FFF';
      out.fillRect(0, 0, W, H);
      out.restore();
      break;
    }
    case 'slideUp': {
      out.save();
      out.globalAlpha = 1;
      out.translate(0, -90 * e);
      prev(out);
      out.restore();
      out.save();
      out.translate(0, H * (1 - easeOutQuint(u)));
      next(out);
      out.restore();
      break;
    }
    case 'glitch': {
      if (u > 0.82) {
        next(out);
        break;
      }
      const chaos = 1 - u;
      prev(out);
      // next drawn in displaced horizontal bands
      const bands = 7;
      for (let b = 0; b < bands; b++) {
        const by = (H / bands) * b;
        const off = Math.sin(b * 21.7 + u * 55) * 90 * chaos;
        out.save();
        out.beginPath();
        out.rect(0, by, W, H / bands + 1);
        out.clip();
        out.translate(off, 0);
        out.globalAlpha = clamp(u * 2, 0, 1);
        next(out);
        out.restore();
      }
      // chroma split flash
      out.save();
      out.globalCompositeOperation = 'screen';
      out.globalAlpha = 0.22 * chaos;
      out.fillStyle = '#F0F';
      out.fillRect(0, 0, W, H);
      out.restore();
      break;
    }
  }
}
