import type { SKRSContext2D, Image } from '@napi-rs/canvas';
import { clamp, lerp, easeOutExpo, easeOutQuint, easeInOutCubic, easeInOutQuint, easeOutCubic, shake, seg, smoothstep } from './easing';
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
  drawImageWithGlint,
  hexA,
  roundRectPath,
  type Box,
} from './draw';
import { displayFont, bodyFont } from './fonts';
import { groundShadow } from './cutout';
import { cameraTransform, applyCam, type CameraPreset } from './camera';

export interface MotionSceneSpec {
  kind: 'hook' | 'productA' | 'productB' | 'endcard' | 'loop';
  durationSec: number;
  /** Big display line (product name / "Today's 5 Finds" / "Shop Now"). */
  title: string;
  /** Gold highlight sub-line (hook/loop + productA can carry one). */
  sub?: string;
  /** "★ 4.8 • ₹999" pill. */
  badge?: string;
  /** Full website URL shown on the CTA end card. */
  url?: string;
  /** Tiny BGM attribution credit line on the end card (captions removed). */
  credit?: string;
  /** Benefit callout lines (productB). */
  callouts?: string[];
  images: (Image | null)[];
  /** Photoroom-style transparent cutout — floats on the animated background. */
  cutout?: Image | null;
  /** Higgsfield-style camera move for this shot. */
  camera?: CameraPreset;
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

  if (spec.cutout) {
    drawHeroCutout(ctx, spec, t, dur, { cx: W / 2, cy: 1010, maxW: 660, maxH: 660 });
  } else {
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
  }

  // Headline SLAMS word-by-word over the top area.
  const { size, lines } = fitDisplay(spec.title, W - SAFE.side * 2, TYPE.hookSize, 2);
  slamText(ctx, lines, W / 2, SAFE.top - 30, size, t, fast ? 0.1 : 0.16);
  textShine(ctx, lines, W / 2, SAFE.top - 30, size, t, fast ? 0.3 : 0.56, spec.accent);

  if (spec.sub) {
    highlightLine(ctx, spec.sub, W / 2, SAFE.bottom - 172, TYPE.subSize, t, fast ? 0.24 : 0.52, spec.accent);
  }
}

function drawProductA(ctx: SKRSContext2D, spec: MotionSceneSpec, t: number, dur: number): void {
  const img = spec.images[0] ?? null;
  // Zones: name TOP (never over the photo) → hero → badge BELOW on dark bg.
  const box: Box = { x: SAFE.side + 18, y: 560, w: W - (SAFE.side + 18) * 2, h: 790, r: 44 };

  // Name slams FIRST, top zone.
  const { size, lines } = fitDisplay(spec.title, W - SAFE.side * 2, TYPE.nameSize, 2);
  slamText(ctx, lines, W / 2, SAFE.top + 36, size, t, 0.12);
  textShine(ctx, lines, W / 2, SAFE.top + 36, size, t, 0.5, spec.accent);

  if (spec.cutout) {
    drawHeroCutout(ctx, spec, t, dur, { cx: W / 2, cy: 985, maxW: 720, maxH: 720 });
  } else {
    // Whip-in camera: card enters from right with a settle overshoot.
    const u = seg(t, 0, MOTION.punchSec);
    const e = easeOutExpo(u);
    const enterX = lerp(120, 0, e);
    const push = 1 + MOTION.pushIn * (t / dur); // continuous slow push-in
    const floatLift = Math.sin((T(spec, t) * Math.PI * 2) / MOTION.floatPeriod) * MOTION.floatAmp;

    ctx.save();
    ctx.translate(enterX, 0);
    ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
    ctx.scale(push, push);
    ctx.translate(-(box.x + box.w / 2), -(box.y + box.h / 2));
    productCard(ctx, img, box, { tilt: lerp(0.035, 0.012, e), lift: floatLift, accent: spec.accent });
    lightSweep(ctx, seg(t, 0.22, MOTION.sweepSec), box);
    ctx.restore();
  }

  // Price/rating sticker pops with spring — BELOW the hero, dark bg, full contrast.
  if (spec.badge) badgePill(ctx, spec.badge, W / 2, 1478, t, 0.42, spec.accent);
  if (spec.badge) snapBurst(ctx, W / 2, 1478, t, 0.42, spec.accent);
}

/** Photoroom-style hero: cutout floats over an accent halo + ground shadow,
 *  driven by the Higgsfield camera preset. */
function drawHeroCutout(
  ctx: SKRSContext2D,
  spec: MotionSceneSpec,
  t: number,
  dur: number,
  lay: { cx: number; cy: number; maxW: number; maxH: number },
): void {
  const img = spec.cutout!;
  const cam = cameraTransform(spec.camera ?? 'crashZoom', t, dur);
  const floatLift = Math.sin((T(spec, t) * Math.PI * 2) / MOTION.floatPeriod) * MOTION.floatAmp;

  const ir = img.width / img.height;
  let dw = lay.maxW;
  let dh = dw / ir;
  if (dh > lay.maxH) {
    dh = lay.maxH;
    dw = dh * ir;
  }
  const dx = lay.cx - dw / 2;
  const dy = lay.cy - dh / 2 + floatLift;

  // Accent halo (breathing) behind the product.
  const halo = ctx.createRadialGradient(lay.cx, lay.cy, 0, lay.cx, lay.cy, lay.maxW * 0.86);
  const pulse = 0.22 + 0.05 * Math.sin(T(spec, t) * 1.7);
  halo.addColorStop(0, hexA(spec.accent, pulse));
  halo.addColorStop(1, hexA(spec.accent, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  // Ground shadow + cutout under the camera move.
  ctx.save();
  applyCam(ctx, cam, lay.cx, lay.cy);
  groundShadow(ctx, lay.cx, dy + dh + 26, dw * 0.92, 0.4);
  // Top glint on the product — composited on the image alone (no scene-bg leak).
  drawImageWithGlint(ctx, img, dx, dy, dw, dh, seg(t, 0.28, MOTION.sweepSec));
  ctx.restore();
}

function drawProductB(ctx: SKRSContext2D, spec: MotionSceneSpec, t: number, dur: number): void {
  const img = spec.images[1] ?? spec.images[0] ?? null;
  // Zones: name top → hero → callouts → badge (no overlaps).
  const box: Box = { x: SAFE.side + 18, y: 430, w: W - (SAFE.side + 18) * 2, h: 770, r: 44 };

  // Small product name above the card.
  if (spec.title) {
    const { size, lines } = fitDisplay(spec.title, W - SAFE.side * 2 - 60, 54, 2);
    slamText(ctx, lines, W / 2, SAFE.top + 14, size, t, 0.06);
    textShine(ctx, lines, W / 2, SAFE.top + 14, size, t, 0.42, spec.accent);
  }

  if (spec.cutout) {
    // ASYMMETRIC COMPOSITION (Creatify): cutout LEFT, feature chips RIGHT
    // with drawing connector lines.
    drawHeroCutout(ctx, spec, t, dur, { cx: 372, cy: 975, maxW: 640, maxH: 720 });
    if (spec.callouts && spec.callouts.length) drawCalloutChips(ctx, spec, t, { x: 574, y: 540, w: 434 }, 400, 900);
  } else {
    const u = seg(t, 0, 0.46);
    const z = lerp(1.14, 1, easeOutQuint(u));
    const push = 1 + MOTION.pushIn * 1.25 * (t / dur);
    const floatLift = Math.sin((T(spec, t) * Math.PI * 2) / MOTION.floatPeriod) * MOTION.floatAmp;

    ctx.save();
    ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
    ctx.scale(z * push, z * push);
    ctx.translate(-(box.x + box.w / 2), -(box.y + box.h / 2));
    productCard(ctx, img, box, { tilt: Math.sin(t * 0.7 + 1) * 0.012, lift: floatLift, accent: spec.accent });
    lightSweep(ctx, seg(t, 0.3, MOTION.sweepSec), box);
    ctx.restore();

    if (spec.callouts && spec.callouts.length) {
      calloutPanel(ctx, spec.callouts, W / 2, 1238, TYPE.highlightSize, t, 0.2, spec.accent);
    }
  }
  if (spec.badge) badgePill(ctx, spec.badge, W / 2, 1532, t, 0.5, spec.accent);
  if (spec.badge) snapBurst(ctx, W / 2, 1532, t, 0.5, spec.accent);
}

/** Feature chips + self-drawing connector lines (the Creatify ad move). */
function drawCalloutChips(
  ctx: SKRSContext2D,
  spec: MotionSceneSpec,
  t: number,
  lay: { x: number; y: number; w: number },
  anchorX: number,
  anchorY: number,
): void {
  const lines = spec.callouts!;
  const chipH = 96;
  const gap = 58;
  for (let i = 0; i < lines.length; i++) {
    const cu = seg(t, 0.22 + i * 0.16, 0.42);
    if (cu <= 0) continue;
    const e = easeOutQuint(cu);
    const cy = lay.y + i * (chipH + gap) + chipH / 2;
    const cx0 = lay.x + lay.w / 2;
    const slideX = lerp(90, 0, e);

    // Connector line: chip edge → product anchor, drawn progressively.
    const lineU = seg(t, 0.3 + i * 0.16, 0.5);
    if (lineU > 0) {
      const sx = lay.x - 6 + slideX;
      const sy = cy;
      const mx = (sx + anchorX) / 2 + 26;
      const my = (sy + anchorY) / 2 - 90 + i * 46;
      ctx.save();
      ctx.strokeStyle = hexA(spec.accent, 0.85);
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const steps = 26;
      for (let s = 0; s <= steps * easeOutQuint(lineU); s++) {
        const k = s / steps;
        const x = (1 - k) * (1 - k) * sx + 2 * (1 - k) * k * mx + k * k * anchorX;
        const y = (1 - k) * (1 - k) * sy + 2 * (1 - k) * k * my + k * k * anchorY;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      // endpoint dot
      const k = easeOutQuint(lineU);
      const ex = (1 - k) * (1 - k) * sx + 2 * (1 - k) * k * mx + k * k * anchorX;
      const ey = (1 - k) * (1 - k) * sy + 2 * (1 - k) * k * my + k * k * anchorY;
      ctx.fillStyle = spec.accent;
      ctx.beginPath();
      ctx.arc(ex, ey, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Chip pill sliding in from the right.
    ctx.save();
    ctx.translate(slideX, 0);
    ctx.globalAlpha = clamp(cu * 1.6, 0, 1);
    ctx.font = bodyFont(36, 500);
    const tw = ctx.measureText(lines[i]).width;
    const pad = 34;
    const bw = tw + pad * 2 + 18;
    roundRectPath(ctx, lay.x + lay.w - bw, cy - chipH / 2, bw, chipH, chipH / 2);
    ctx.fillStyle = 'rgba(12,16,38,0.82)';
    ctx.fill();
    ctx.strokeStyle = hexA(spec.accent, 0.75);
    ctx.lineWidth = 2.5;
    ctx.stroke();
    // accent dot
    ctx.fillStyle = spec.accent;
    ctx.beginPath();
    ctx.arc(lay.x + lay.w - bw + 30, cy, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(lines[i], lay.x + lay.w - bw + 52, cy + 1);
    ctx.restore();
  }
}

/** CapCut micro-effect: a glint band sweeping across the finished headline. */
function textShine(
  ctx: SKRSContext2D,
  lines: string[],
  cx: number,
  topY: number,
  size: number,
  t: number,
  t0: number,
  accent: string,
): void {
  const u = seg(t, t0, 0.55);
  if (u <= 0 || u >= 1) return;
  const lh = size * 1.06;
  const totalH = lines.length * lh;
  const x = lerp(cx - W * 0.55, cx + W * 0.55, easeInOutQuint(u));
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.5 * Math.sin(Math.PI * u);
  const g = ctx.createLinearGradient(x - 150, topY, x + 150, topY + totalH);
  g.addColorStop(0, hexA(accent, 0));
  g.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, hexA(accent, 0));
  ctx.fillStyle = g;
  ctx.fillRect(cx - W / 2, topY - 8, W, totalH + 16);
  ctx.restore();
}

/** CapCut sticker burst: short rays flash out when a badge pops. */
function snapBurst(ctx: SKRSContext2D, cx: number, cy: number, t: number, t0: number, accent: string): void {
  const u = seg(t, t0, 0.28);
  if (u <= 0 || u >= 1) return;
  const e = easeOutCubic(u);
  ctx.save();
  ctx.globalAlpha = (1 - u) * 0.85;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI * 2 * i) / 10 + 0.31;
    const r0 = lerp(58, 118, e);
    const r1 = r0 + lerp(34, 8, e);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.72);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 0.72);
    ctx.stroke();
  }
  ctx.restore();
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
  if (spec.url) {
    ctx.save();
    ctx.globalAlpha = clamp((t - 0.52) / 0.4, 0, 1);
    ctx.font = bodyFont(TYPE.subSize + 2, 600);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fillStarText(ctx, spec.url, cx, 1222, spec.accent);
    ctx.restore();
  }
  if (spec.credit) {
    ctx.save();
    ctx.globalAlpha = clamp((t - 0.52) / 0.4, 0, 1) * 0.55;
    ctx.font = bodyFont(TYPE.subSize - 12, 500);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fillStarText(ctx, spec.credit.slice(0, 64), cx, 1382, PALETTE.subText);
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
