/**
 * PHOTOROOM-STYLE PRODUCT CUTOUT — background removal with zero external APIs.
 *
 * E-commerce catalog photos almost always sit on a plain studio background.
 * This engine exploits that: adaptive border-color estimation + scanline
 * flood-fill from every edge + largest-foreground-component keep + alpha
 * feather. The result is a transparent PNG cutout the motion engine floats on
 * its own animated backgrounds — the "product looks like the product" magic.
 *
 * Contract: extractCutout(absPath) → cutout PNG path | null.
 * null = extraction unsafe (busy background / coverage out of range) — the
 * caller falls back to the photo-card treatment. Never fails hard.
 */
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';

const WORK_W = 480;
const COVERAGE_MIN = 0.12; // <12% foreground = fragment/smear, not a product shot
const COVERAGE_MAX = 0.94; // >94% = background not detected at all

function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  // Luminance-weighted RGB distance — keeps white products on white-ish
  // backgrounds from vanishing when the hue differs subtly.
  const rm = (r1 + r2) / 2;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

export async function extractCutout(absPath: string, cacheDir: string): Promise<string | null> {
  try {
    const key = crypto.createHash('sha1').update(`cutout-v1|${absPath}`).digest('hex').slice(0, 16);
    const outPath = path.join(cacheDir, `${key}.png`);
    try {
      const st = await fs.stat(outPath);
      if (st.size > 2000) return outPath;
    } catch {
      /* compute */
    }

    const img: Image = await loadImage(absPath);
    const ratio = WORK_W / img.width;
    const w = WORK_W;
    const h = Math.max(8, Math.round(img.height * ratio));
    const c = createCanvas(w, h);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    const px = data.data;
    const n = w * h;

    // ── 1. Border color model: median + spread of the 1-px frame ──
    const border: number[][] = [];
    for (let x = 0; x < w; x++) {
      border.push([px[(x) * 4], px[(x) * 4 + 1], px[(x) * 4 + 2]]);
      const yb = (h - 1) * w + x;
      border.push([px[yb * 4], px[yb * 4 + 1], px[yb * 4 + 2]]);
    }
    for (let y = 0; y < h; y++) {
      const a = y * w;
      border.push([px[a * 4], px[a * 4 + 1], px[a * 4 + 2]]);
      const b = y * w + (w - 1);
      border.push([px[b * 4], px[b * 4 + 1], px[b * 4 + 2]]);
    }
    const med = (arr: number[]) => {
      const s = [...arr].sort((p, q) => p - q);
      return s[Math.floor(s.length / 2)];
    };
    const br = med(border.map((v) => v[0]));
    const bg = med(border.map((v) => v[1]));
    const bb = med(border.map((v) => v[2]));
    const spread = med(border.map((v) => colorDist(v[0], v[1], v[2], br, bg, bb)));
    // Adaptive threshold: tight on clean studio bg, looser on textured bg.
    const TH = Math.min(96, Math.max(34, spread * 2.6 + 18));

    // ── 2. Neighbor-diffusion flood-fill from every border pixel ──
    // Each step compares to the DISCOVERING pixel (follows smooth gradients on
    // textured backgrounds) with a loose global gate toward the border median
    // (stops the fill from wandering deep into the product). Two passes:
    // strict first, then a looser retry for stubborn textured backgrounds.
    const runFill = (T_LOCAL: number, T_GLOBAL: number): { isBg: Uint8Array; removed: number } => {
      const isBg = new Uint8Array(n);
      const stack: number[] = [];
      const tryPush = (i: number, fromR: number, fromG: number, fromB: number) => {
        if (isBg[i]) return;
        const o = i * 4;
        const r = px[o];
        const g = px[o + 1];
        const b = px[o + 2];
        if (colorDist(r, g, b, fromR, fromG, fromB) <= T_LOCAL && colorDist(r, g, b, br, bg, bb) <= T_GLOBAL) {
          isBg[i] = 1;
          stack.push(i);
        }
      };
      for (let x = 0; x < w; x++) {
        tryPush(x, br, bg, bb);
        tryPush((h - 1) * w + x, br, bg, bb);
      }
      for (let y = 0; y < h; y++) {
        tryPush(y * w, br, bg, bb);
        tryPush(y * w + (w - 1), br, bg, bb);
      }
      while (stack.length) {
        const i = stack.pop()!;
        const o = i * 4;
        const r = px[o];
        const g = px[o + 1];
        const b = px[o + 2];
        const x = i % w;
        const y = (i / w) | 0;
        if (x > 0) tryPush(i - 1, r, g, b);
        if (x < w - 1) tryPush(i + 1, r, g, b);
        if (y > 0) tryPush(i - w, r, g, b);
        if (y < h - 1) tryPush(i + w, r, g, b);
      }
      let removed = 0;
      for (let i = 0; i < n; i++) if (isBg[i]) removed++;
      return { isBg, removed };
    };

    let { isBg, removed } = runFill(34, Math.min(220, TH + 130));
    if (removed / n < 0.05) {
      ({ isBg, removed } = runFill(52, 255));
    }
    // If almost nothing matched the background model, extraction is unsafe.
    if (removed / n < 0.05) return null;

    // ── 3. Foreground = not bg; keep the LARGEST connected component ──
    const fg = new Uint8Array(n);
    let fgCount = 0;
    for (let i = 0; i < n; i++)
      if (!isBg[i]) {
        fg[i] = 1;
        fgCount++;
      }
    const coverage = fgCount / n;
    if (coverage < COVERAGE_MIN || coverage > COVERAGE_MAX) return null;

    const label = new Int32Array(n).fill(-1);
    let bestLabel = -1;
    let bestSize = 0;
    let labelCount = 0;
    for (let i = 0; i < n; i++) {
      if (!fg[i] || label[i] >= 0) continue;
      const q = [i];
      label[i] = labelCount;
      let size = 0;
      while (q.length) {
        const j = q.pop()!;
        size++;
        const x = j % w;
        const y = (j / w) | 0;
        const nbrs = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
        for (const k of nbrs) {
          if (k >= 0 && fg[k] && label[k] < 0) {
            label[k] = labelCount;
            q.push(k);
          }
        }
      }
      if (size > bestSize) {
        bestSize = size;
        bestLabel = labelCount;
      }
      labelCount++;
    }

    // ── 3b. Quality gate: reject slivers / partial fragments ──
    // A real product silhouette fills a good share of its bounding box and
    // dominates the foreground. Thin smears (e.g. one surviving strap) and
    // scattered fragments fail this → fall back to card mode.
    {
      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;
      for (let i = 0; i < n; i++) {
        if (label[i] !== bestLabel) continue;
        const x = i % w;
        const y = (i / w) | 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const bboxArea = Math.max(1, (maxX - minX + 1) * (maxY - minY + 1));
      const bboxFill = bestSize / bboxArea;
      const dominance = fgCount > 0 ? bestSize / fgCount : 0;
      if (bboxFill < 0.22 || dominance < 0.35) return null;
      // Erode-survival: two rounds of 4-neighbour erosion. A solid product
      // keeps most of its core; a thin smear (e.g. a white product eaten off a
      // white background) collapses. Rejects partial-remnant cutouts.
      let core = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (label[i] === bestLabel) core[i] = 1;
      for (let round = 0; round < 2; round++) {
        const next = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
          if (!core[i]) continue;
          const x = i % w;
          const y = (i / w) | 0;
          if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && core[i - 1] && core[i + 1] && core[i - w] && core[i + w]) {
            next[i] = 1;
          }
        }
        core = next;
      }
      let coreCount = 0;
      for (let i = 0; i < n; i++) if (core[i]) coreCount++;
      if (bestSize > 0 && coreCount / bestSize < 0.3) return null;
      // Foreground/background similarity: a white product on a white (or
      // near-white) background is the classic cutout killer — the fill eats the
      // product and leaves a smear. If the kept product's average color is too
      // close to the background median, fall back to card mode.
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let i = 0; i < n; i++) {
        if (label[i] !== bestLabel) continue;
        const o = i * 4;
        sr += px[o];
        sg += px[o + 1];
        sb += px[o + 2];
      }
      const fr = sr / Math.max(1, bestSize);
      const fg2 = sg / Math.max(1, bestSize);
      const fb = sb / Math.max(1, bestSize);
      if (colorDist(fr, fg2, fb, br, bg, bb) < 48) return null;
      if (process.env.CUTOUT_DEBUG) {
        console.error(`[cutout] bboxFill=${bboxFill.toFixed(2)} dom=${dominance.toFixed(2)} core=${(coreCount / Math.max(1, bestSize)).toFixed(2)} fg=(${fr | 0},${fg2 | 0},${fb | 0}) bg=(${br},${bg},${bb}) dist=${colorDist(fr, fg2, fb, br, bg, bb) | 0} cov=${(coverage * 100) | 0}%`);
      }
    }

    // ── 4. Alpha mask → erode (kills the white fringe) → feather → apply ──
    const maskCanvas = createCanvas(w, h);
    const mctx = maskCanvas.getContext('2d');
    const maskData = mctx.createImageData(w, h);
    // Erode 1px: any kept pixel touching the background loses its halo edge.
    const keep = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!fg[i] || label[i] !== bestLabel) continue;
      const x = i % w;
      const y = (i / w) | 0;
      let touchesBg = false;
      for (let dy = -1; dy <= 1 && !touchesBg; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (!fg[j] || label[j] !== bestLabel) {
            touchesBg = true;
            break;
          }
        }
      }
      if (!touchesBg) keep[i] = 1;
    }
    for (let i = 0; i < n; i++) {
      const on = keep[i] ? 255 : 0;
      maskData.data[i * 4] = 255;
      maskData.data[i * 4 + 1] = 255;
      maskData.data[i * 4 + 2] = 255;
      maskData.data[i * 4 + 3] = on;
    }
    mctx.putImageData(maskData, 0, 0);

    const out = createCanvas(img.width, img.height);
    const octx = out.getContext('2d');
    octx.drawImage(img, 0, 0);
    // Feathered mask: blur slightly, then destination-in keeps product alpha.
    const feather = createCanvas(w, h);
    const fctx = feather.getContext('2d');
    fctx.filter = 'blur(2.2px)';
    fctx.drawImage(maskCanvas, 0, 0);
    fctx.filter = 'none';
    octx.globalCompositeOperation = 'destination-in';
    octx.drawImage(feather, 0, 0, img.width, img.height);
    octx.globalCompositeOperation = 'source-over';

    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(outPath, out.toBuffer('image/png'));
    return outPath;
  } catch {
    return null;
  }
}

/** Soft elliptical ground shadow for a floating cutout (draw BEFORE the image). */
export function groundShadow(
  ctx: ReturnType<ReturnType<typeof createCanvas>['getContext']>,
  cx: number,
  groundY: number,
  w: number,
  alpha = 0.42,
): void {
  const g = ctx.createRadialGradient(cx, groundY, 0, cx, groundY, w * 0.52);
  g.addColorStop(0, `rgba(0,0,0,${alpha})`);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.save();
  ctx.translate(cx, groundY);
  ctx.scale(1, 0.24);
  ctx.translate(-cx, -groundY);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, groundY, w * 0.52, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
