import type { SKRSContext2D, Image, Canvas } from '@napi-rs/canvas';
import { createCanvas } from '@napi-rs/canvas';
import { clamp, lerp, easeOutExpo, easeOutQuint, spring } from './easing';
import { PALETTE, TYPE, MOTION, SAFE, W, H } from './stylePack';
import { displayFont, bodyFont } from './fonts';

/** ── Background layers ─────────────────────────────────────────────────── */

export function gradientWash(ctx: SKRSContext2D, t: number, accent: string): void {
  const base = ctx.createLinearGradient(0, 0, W * 0.35, H);
  base.addColorStop(0, PALETTE.bgDeep);
  base.addColorStop(0.55, PALETTE.bgMid);
  base.addColorStop(1, PALETTE.bgDeep);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  // Two drifting accent glows (slow orbit = the frame always breathes).
  for (let i = 0; i < 2; i++) {
    const ph = t * 0.35 + i * 2.4;
    const cx = W * (0.28 + 0.44 * i) + Math.sin(ph) * 120;
    const cy = H * (0.22 + 0.5 * i) + Math.cos(ph * 0.8) * 140;
    const r = 620 + Math.sin(ph * 1.3) * 60;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, hexA(accent, i === 0 ? 0.20 : 0.13));
    g.addColorStop(1, hexA(accent, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}

let noiseTile: Canvas | null = null;
export function grain(ctx: SKRSContext2D, frame: number): void {
  if (!noiseTile) {
    const tile = createCanvas(256, 256);
    const nctx = tile.getContext('2d');
    const img = nctx.createImageData(256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 118 + Math.floor(Math.random() * 40);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    nctx.putImageData(img, 0, 0);
    noiseTile = tile;
  }
  ctx.save();
  ctx.globalAlpha = 0.055;
  ctx.globalCompositeOperation = 'overlay';
  const ox = (frame * 37) % 256;
  const oy = (frame * 61) % 256;
  for (let y = -oy; y < H; y += 256) for (let x = -ox; x < W; x += 256) ctx.drawImage(noiseTile, x, y);
  ctx.restore();
}

export function vignette(ctx: SKRSContext2D, strength = 0.42): void {
  const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.24, W / 2, H / 2, H * 0.72);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(4,6,18,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

export function bokeh(ctx: SKRSContext2D, t: number, accent: string, count = 12): void {
  for (let i = 0; i < count; i++) {
    const seed = i * 137.5;
    const x = ((seed * 7.3) % W) + Math.sin(t * 0.5 + seed) * 40;
    const y = ((seed * 13.7 + t * (14 + (i % 4) * 8)) % (H + 160)) - 80;
    const r = 3 + (i % 5) * 4.5;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
    g.addColorStop(0, hexA(accent, 0.30));
    g.addColorStop(1, hexA(accent, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r * 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Diagonal light sweep across the product card (the "premium unbox" glint). */
export function lightSweep(ctx: SKRSContext2D, u: number, box: Box): void {
  if (u <= 0 || u >= 1) return;
  const x = lerp(box.x - 320, box.x + box.w + 320, easeOutQuint(u));
  ctx.save();
  ctx.beginPath();
  roundRectPath(ctx, box.x, box.y, box.w, box.h, box.r ?? 36);
  ctx.clip();
  const g = ctx.createLinearGradient(x - 160, box.y, x + 160, box.y + box.h);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.20)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();
}

/** ── Shape helpers ─────────────────────────────────────────────────────── */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  r?: number;
}

export function roundRectPath(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Glass product card: photo (cover-fit) + border + deep shadow + float. */
export function productCard(
  ctx: SKRSContext2D,
  img: Image | null,
  box: Box,
  opts: { tilt: number; lift: number; accent: string },
): void {
  const { x, y, w, h, r = 36 } = box;
  const yy = y + opts.lift;
  ctx.save();
  // Shadow
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 28;
  roundRectPath(ctx, x, yy, w, h, r);
  ctx.fillStyle = 'rgba(16,20,44,0.9)';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // Tilt (micro dutch angle — Higgsfield flavour)
  ctx.translate(x + w / 2, yy + h / 2);
  ctx.rotate(opts.tilt);
  ctx.translate(-(x + w / 2), -(yy + h / 2));

  roundRectPath(ctx, x, yy, w, h, r);
  ctx.save();
  ctx.clip();
  if (img) drawImageCover(ctx, img, x, yy, w, h);
  else {
    ctx.fillStyle = PALETTE.bgHigh;
    ctx.fillRect(x, yy, w, h);
  }
  // Inner edge glow in the accent
  const eg = ctx.createLinearGradient(x, yy, x, yy + h);
  eg.addColorStop(0, hexA(opts.accent, 0.22));
  eg.addColorStop(0.18, hexA(opts.accent, 0));
  eg.addColorStop(0.82, hexA(opts.accent, 0));
  eg.addColorStop(1, hexA(opts.accent, 0.16));
  ctx.fillStyle = eg;
  ctx.fillRect(x, yy, w, h);
  ctx.restore();

  // Border
  roundRectPath(ctx, x, yy, w, h, r);
  ctx.strokeStyle = PALETTE.glassBorder;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

export function drawImageCover(ctx: SKRSContext2D, img: Image, x: number, y: number, w: number, h: number): void {
  const ir = img.width / img.height;
  const br = w / h;
  let sw = img.width;
  let sh = img.height;
  if (ir > br) sw = img.height * br;
  else sh = img.width / br;
  const sx = (img.width - sw) / 2;
  const sy = (img.height - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

/** ── Kinetic typography ────────────────────────────────────────────────── */

export function wrapWords(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export function fitDisplay(text: string, maxW: number, startSize: number, maxLines: number): { size: number; lines: string[] } {
  let size = startSize;
  for (; size > 36; size -= 4) {
    const lines = wrapWords(text.toUpperCase(), Math.max(6, Math.round(maxW / (size * 0.46))));
    if (lines.length <= maxLines) {
      const c = measureCtx();
      c.font = displayFont(size);
      if (lines.every((l) => c.measureText(l).width <= maxW)) return { size, lines };
    }
  }
  return { size: 38, lines: wrapWords(text.toUpperCase(), 14).slice(0, maxLines) };
}

let _mctx: SKRSContext2D | null = null;
function measureCtx(): SKRSContext2D {
  if (!_mctx) _mctx = createCanvas(8, 8).getContext('2d');
  return _mctx;
}

/**
 * Word-by-word SLAM: each word drops in with overshoot + blur-to-sharp,
 * staggered — the CapCut/Reels kinetic-headline move.
 */
export function slamText(
  ctx: SKRSContext2D,
  lines: string[],
  cx: number,
  topY: number,
  size: number,
  t: number,
  t0: number,
  color = PALETTE.text,
): number {
  ctx.save();
  ctx.font = displayFont(size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const lh = size * 1.06;
  let wi = 0;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const words = line.split(' ');
    const totalW = ctx.measureText(line).width;
    let x = cx - totalW / 2;
    for (const word of words) {
      const ww = ctx.measureText(word).width;
      const u = (t - t0 - wi * MOTION.wordStagger) / MOTION.slamSec;
      wi++;
      if (u <= 0) {
        x += ww + ctx.measureText(' ').width;
        continue;
      }
      const e = easeOutExpo(u);
      const dy = lerp(-46, 0, e);
      const sc = lerp(1.28, 1, e);
      const alpha = clamp(u * 2.2, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x + ww / 2, topY + li * lh + dy + size / 2);
      ctx.scale(sc, sc);
      ctx.fillStyle = color;
      ctx.fillText(word, 0, 0);
      ctx.restore();
      x += ww + ctx.measureText(' ').width;
    }
  }
  ctx.restore();
  return topY + lines.length * lh;
}

/** Highlight bar that wipes in behind a sub-line (then the text fades up). */
export function highlightLine(
  ctx: SKRSContext2D,
  text: string,
  cx: number,
  y: number,
  size: number,
  t: number,
  t0: number,
  accent: string,
): number {
  ctx.font = bodyFont(size, 600);
  const tw = measureStarText(ctx, text);
  const pad = size * 0.55;
  const barW = tw + pad * 2;
  const barH = size * 1.62;
  const u = (t - t0) / 0.5;
  const e = easeOutQuint(clamp(u, 0, 1));
  ctx.save();
  // bar
  ctx.globalAlpha = 0.92;
  const bw = barW * e;
  roundRectPath(ctx, cx - bw / 2, y, bw, barH, barH / 2);
  const g = ctx.createLinearGradient(cx - bw / 2, y, cx + bw / 2, y + barH);
  g.addColorStop(0, hexA(accent, 0.95));
  g.addColorStop(1, hexA(accent, 0.72));
  ctx.fillStyle = g;
  ctx.fill();
  // text
  const tu = clamp((t - t0 - 0.16) / 0.34, 0, 1);
  ctx.globalAlpha = tu;
  ctx.font = bodyFont(size, 700);
  fillStarText(ctx, text, cx, y + barH / 2, '#12142B');
  ctx.restore();
  return y + barH;
}

/** Price/rating pill — springs in like a sticker (CapCut badge physics). */
export function badgePill(
  ctx: SKRSContext2D,
  text: string,
  cx: number,
  y: number,
  t: number,
  t0: number,
  accent: string,
): void {
  const u = (t - t0) / MOTION.badgePopSec;
  if (u <= 0) return;
  const s = spring(u);
  ctx.save();
  ctx.translate(cx, y);
  ctx.scale(0.82 + 0.18 * s + Math.max(0, (s - 1)) * 0.25, 0.82 + 0.18 * s + Math.max(0, (s - 1)) * 0.25);
  ctx.globalAlpha = clamp(u * 2, 0, 1);
  ctx.font = bodyFont(TYPE.badgeSize, 700);
  const tw = measureStarText(ctx, text);
  const pad = TYPE.badgeSize * 0.85;
  const bw = tw + pad * 2;
  const bh = TYPE.badgeSize * 2.05;
  roundRectPath(ctx, -bw / 2, -bh / 2, bw, bh, bh / 2);
  ctx.fillStyle = PALETTE.pillFill;
  ctx.fill();
  ctx.strokeStyle = hexA(accent, 0.9);
  ctx.lineWidth = 3.5;
  ctx.stroke();
  fillStarText(ctx, text, 0, 2, PALETTE.text);
  ctx.restore();
}

/** Glass panel with a typed line reveal (benefit callouts). */
export function calloutPanel(
  ctx: SKRSContext2D,
  lines: string[],
  cx: number,
  y: number,
  size: number,
  t: number,
  t0: number,
  accent: string,
): number {
  const lh = size * 1.38;
  const pad = size * 0.9;
  let maxW = 0;
  ctx.font = bodyFont(size, 500);
  for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
  const pw = maxW + pad * 2;
  const ph = lines.length * lh + pad * 1.1;
  const u = easeOutQuint(clamp((t - t0) / 0.45, 0, 1));
  ctx.save();
  ctx.globalAlpha = u;
  ctx.translate(cx - pw / 2, y + lerp(26, 0, u));
  roundRectPath(ctx, 0, 0, pw, ph, 28);
  ctx.fillStyle = PALETTE.glassFill;
  ctx.fill();
  ctx.strokeStyle = PALETTE.glassBorder;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  // accent tick
  roundRectPath(ctx, 0, 0, 10, ph, 5);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < lines.length; i++) {
    const lu = clamp((t - t0 - 0.14 - i * 0.11) / 0.3, 0, 1);
    if (lu <= 0) continue;
    ctx.globalAlpha = u * lu;
    ctx.font = bodyFont(size, 500);
    ctx.fillStyle = PALETTE.text;
    ctx.fillText(lines[i], pad, pad * 0.55 + lh * i + lh / 2);
  }
  ctx.restore();
  return y + ph;
}

/** CTA underline sweep + breathing scale for the endcard. */
export function ctaUnderline(ctx: SKRSContext2D, cx: number, y: number, w: number, u: number, accent: string): void {
  const e = easeOutQuint(clamp(u, 0, 1));
  ctx.save();
  roundRectPath(ctx, cx - (w * e) / 2, y, w * e, 12, 6);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.restore();
}

/** Brand chip — quiet, always present, top-right (below phone UI). */
export function brandChip(ctx: SKRSContext2D, brand: string, accent: string): void {
  ctx.save();
  ctx.font = bodyFont(TYPE.chipSize, 600);
  const tw = ctx.measureText(brand).width;
  const pad = TYPE.chipSize * 0.8;
  const bw = tw + pad * 2;
  const bh = TYPE.chipSize * 2.2;
  const x = W - SAFE.side - bw;
  const y = SAFE.top - 118;
  roundRectPath(ctx, x, y, bw, bh, bh / 2);
  ctx.fillStyle = 'rgba(10,13,31,0.6)';
  ctx.fill();
  ctx.strokeStyle = hexA(accent, 0.55);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = PALETTE.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(brand, x + bw / 2, y + bh / 2 + 1);
  ctx.restore();
}

/** 5-point star drawn as a PATH — Anton/Poppins lack the ★ glyph (tofu). */
/**
 * Draw an image with a diagonal glint that ONLY lands on the image's own
 * pixels (offscreen layer + source-atop). A plain source-atop over the live
 * scene canvas would still paint the scene background — the glint must be
 * composited against the image alone.
 */
export function drawImageWithGlint(
  ctx: SKRSContext2D,
  img: Image,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  glintU: number,
): void {
  const lw = Math.max(1, Math.round(dw));
  const lh = Math.max(1, Math.round(dh));
  const layer = createCanvas(lw, lh);
  const lctx = layer.getContext('2d');
  lctx.drawImage(img, 0, 0, dw, dh);
  const glint = lctx.createLinearGradient(0, 0, dw, dh * 0.35);
  glint.addColorStop(0, 'rgba(255,255,255,0)');
  glint.addColorStop(clamp(glintU, 0, 1), 'rgba(255,255,255,0.16)');
  glint.addColorStop(1, 'rgba(255,255,255,0)');
  lctx.globalCompositeOperation = 'source-atop';
  lctx.fillStyle = glint;
  lctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(layer as unknown as Image, dx, dy);
}

export function drawStar(ctx: SKRSContext2D, cx: number, cy: number, r: number, fill: string): void {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.44;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Text with inline ★ glyphs replaced by drawn stars (centered/middle). */
export function fillStarText(
  ctx: SKRSContext2D,
  text: string,
  cx: number,
  cy: number,
  color: string,
  starRatio = 0.62,
): void {
  const size = parseFloat(String(ctx.font).match(/(\d+(?:\.\d+)?)px/)?.[1] ?? '40');
  const parts = text.split('★');
  ctx.save();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  const spaceW = ctx.measureText(' ').width;
  const starW = size * starRatio * 1.28;
  let total = 0;
  parts.forEach((p, i) => {
    if (i > 0) total += starW;
    if (p) total += ctx.measureText(p).width;
    if (i < parts.length - 1 && p) {
      const next = parts[i + 1];
      if (next && !/^[.,·+]/.test(next)) total += spaceW * 0;
    }
  });
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) {
      drawStar(ctx, x + starW / 2, cy - size * 0.04, size * starRatio * 0.58, color);
      x += starW;
    }
    const p = parts[i];
    if (p) {
      ctx.fillText(p, x, cy);
      x += ctx.measureText(p).width;
    }
  }
  ctx.restore();
}

export function measureStarText(ctx: SKRSContext2D, text: string): number {
  const size = parseFloat(String(ctx.font).match(/(\d+(?:\.\d+)?)px/)?.[1] ?? '40');
  const starW = size * 0.62 * 1.28;
  let total = 0;
  for (const [i, p] of text.split('★').entries()) {
    if (i > 0) total += starW;
    if (p) total += ctx.measureText(p).width;
  }
  return total;
}

export function hexA(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
