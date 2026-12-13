import { createCanvas, GlobalFonts, loadImage, type SKRSContext2D, type Image } from '@napi-rs/canvas';
import fs from 'fs/promises';
import path from 'path';
import type { Product, WebsiteConfig } from '../types';
import { POSTER_DIR, CACHE_DIR, hashId, fileExists } from '../store';
import { fetchBinary, domainOf } from '../scanner/fetcher';
import { styleById, type PosterStyleDef } from './styles';

// ─────────────────────────────────────────────────────────────────────────────
// Poster Renderer — composes promotional posters from the REAL product image
// plus verified product data. Works fully offline (manual fallback engine).
// ─────────────────────────────────────────────────────────────────────────────

let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  const candidates: [string, string][] = [
    ['node_modules/@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf', 'Inter'],
    ['node_modules/@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf', 'Inter'],
    ['node_modules/@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf', 'Inter'],
    ['node_modules/@expo-google-fonts/poppins/400Regular/Poppins_400Regular.ttf', 'Poppins'],
    ['node_modules/@expo-google-fonts/poppins/500Medium/Poppins_500Medium.ttf', 'Poppins'],
    ['node_modules/@expo-google-fonts/poppins/600SemiBold/Poppins_600SemiBold.ttf', 'Poppins'],
    ['node_modules/@expo-google-fonts/poppins/700Bold/Poppins_700Bold.ttf', 'Poppins'],
  ];
  for (const [rel, family] of candidates) {
    const p = path.join(process.cwd(), rel);
    try {
      GlobalFonts.registerFromPath(p, family);
    } catch {
      /* fall back to system fonts */
    }
  }
  // Guaranteed floor: the bundled DejaVuSans is git-tracked + traced into every
  // serverless function. Register it UNDER the design family names when the
  // Google font files are missing so poster text NEVER renders blank/garbled.
  const floor = path.join(process.cwd(), 'src', 'lib', 'fonts', 'DejaVuSans.ttf');
  for (const family of ['Inter', 'Poppins', 'DejaVuSans']) {
    if (!GlobalFonts.has(family)) {
      try {
        GlobalFonts.registerFromPath(floor, family);
      } catch {
        /* nothing left to try */
      }
    }
  }
  fontsReady = true;
}

export interface PosterFormat {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const POSTER_FORMATS: PosterFormat[] = [
  { id: 'ig-feed', label: 'Instagram Feed 1080×1350', width: 1080, height: 1350 },
  { id: 'ig-story', label: 'Instagram Story 1080×1920', width: 1080, height: 1920 },
  { id: 'fb', label: 'Facebook 1080×1350', width: 1080, height: 1350 },
  { id: 'pinterest', label: 'Pinterest 1000×1500', width: 1000, height: 1500 },
];

async function loadProductImage(product: Product): Promise<Image | null> {
  // Bounded on purpose: slow image hosts must never stall the pipeline.
  for (const url of product.images.slice(0, 3)) {
    const cachePath = path.join(CACHE_DIR, `${hashId(url)}.img`);
    try {
      if (await fileExists(cachePath)) {
        return await loadImage(cachePath);
      }
    } catch {
      /* try next */
    }
    try {
      const res = await fetchBinary(url, 8000);
      if (res) {
        await fs.writeFile(cachePath, res.buf);
        return await loadImage(res.buf);
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

function wrapText(ctx: SKRSContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const attempt = current ? `${current} ${word}` : word;
    if (ctx.measureText(attempt).width <= maxWidth) {
      current = attempt;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  if (lines.length === maxLines) {
    const consumed = lines.join(' ').split(/\s+/).length;
    if (consumed < words.length) {
      let last = lines[maxLines - 1];
      while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 1) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines;
}

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitImage(ctx: SKRSContext2D, img: Image, x: number, y: number, w: number, h: number, rounded: number) {
  const scale = Math.min(w / img.width, h / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.save();
  roundRect(ctx, x, y, w, h, rounded);
  ctx.clip();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, w, h);
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  ctx.restore();
}

function headlineSize(ctx: SKRSContext2D, text: string, font: string, maxW: number, maxLines: number, start: number): { size: number; lines: string[] } {
  let size = start;
  while (size > 26) {
    ctx.font = `700 ${size}px ${font}`;
    const lines = wrapText(ctx, text, maxW, maxLines);
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    if (widest <= maxW && lines.join(' ').length >= text.replace(/\s+/g, ' ').trim().length - 6) return { size, lines };
    if (widest <= maxW) return { size, lines };
    size -= 4;
  }
  ctx.font = `700 ${size}px ${font}`;
  return { size, lines: wrapText(ctx, text, maxW, maxLines) };
}

export interface RenderPosterOptions {
  styleId: string;
  formatId: string;
  outDir: string;
  /** Creative Director headline override (must stay faithful to product data) */
  headline?: string;
  /** Creative Director highlight selection (verbatim product facts) */
  highlights?: string[];
  /** Optional AI-generated backdrop (the real product photo is always composited on top unchanged) */
  backgroundBuffer?: Buffer;
}

export interface RenderedPoster {
  format: string;
  style: string;
  path: string; // absolute
  relPath: string; // data-relative for API serving
  width: number;
  height: number;
}

export async function renderPoster(
  product: Product,
  config: WebsiteConfig,
  opts: RenderPosterOptions,
): Promise<RenderedPoster> {
  registerFonts();
  const style = styleById(opts.styleId);
  const format = POSTER_FORMATS.find((f) => f.id === opts.formatId) ?? POSTER_FORMATS[0];
  const W = format.width;
  const H = format.height;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Background — style gradient/texture, or an AI-generated backdrop with a
  // readability overlay (the product photo on top always stays the REAL one)
  if (opts.backgroundBuffer) {
    try {
      const bgImg = await loadImage(opts.backgroundBuffer);
      // cover-fit
      const scale = Math.max(W / bgImg.width, H / bgImg.height);
      const dw = bgImg.width * scale;
      const dh = bgImg.height * scale;
      ctx.drawImage(bgImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
      ctx.fillStyle = 'rgba(8, 10, 18, 0.42)';
      ctx.fillRect(0, 0, W, H);
    } catch {
      style.bg(ctx, W, H);
    }
  } else {
    style.bg(ctx, W, H);
  }

  const isStory = format.id === 'ig-story';
  const margin = Math.round(W * 0.075);
  const domain = domainOf(config.ctaUrl || config.url) || domainOf(config.url) || 'your site';
  const siteName = config.name || domain;

  // ── Badge ──────────────────────────────────────────────────────────────────
  let cursorY = margin + 10;
  if (style.badge) {
    ctx.font = `600 ${Math.round(W * 0.026)}px Inter`;
    const bw = ctx.measureText(style.badge).width + W * 0.07;
    const bh = W * 0.062;
    ctx.fillStyle = style.accent;
    roundRect(ctx, margin, cursorY, bw, bh, bh / 2);
    ctx.fill();
    ctx.fillStyle = style.accentInk;
    ctx.textBaseline = 'middle';
    ctx.fillText(style.badge, margin + W * 0.035, cursorY + bh / 2);
    cursorY += bh + W * 0.045;
    ctx.textBaseline = 'alphabetic';
  }

  // ── Product image (the REAL product) ───────────────────────────────────────
  const imgAreaH = isStory ? H * 0.42 : H * 0.44;
  const imgAreaW = W - margin * 2;
  const imgTop = cursorY;

  // Frame / card behind the product image
  if (style.frameShadow) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = W * 0.035;
    ctx.shadowOffsetY = W * 0.012;
    ctx.fillStyle = style.cardBg;
    roundRect(ctx, margin, imgTop, imgAreaW, imgAreaH, W * 0.035);
    ctx.fill();
    ctx.restore();
  } else {
    ctx.fillStyle = style.cardBg;
    roundRect(ctx, margin, imgTop, imgAreaW, imgAreaH, W * 0.035);
    ctx.fill();
  }

  const img = await loadProductImage(product);
  const pad = Math.round(W * 0.03);
  if (img) {
    fitImage(ctx, img, margin + pad, imgTop + pad, imgAreaW - pad * 2, imgAreaH - pad * 2, W * 0.02);
  } else {
    // Honest placeholder — never substitute an unrelated fake product image
    ctx.fillStyle = style.inkSoft;
    ctx.font = `500 ${Math.round(W * 0.032)}px Inter`;
    ctx.textAlign = 'center';
    ctx.fillText('Product image unavailable — add images on your website', W / 2, imgTop + imgAreaH / 2);
    ctx.textAlign = 'left';
  }
  cursorY = imgTop + imgAreaH + W * 0.055;

  // ── Headline ───────────────────────────────────────────────────────────────
  const headlineText = (opts.headline ?? product.name).slice(0, 120);
  const headStart = isStory ? 88 : 72;
  const { size: headSize, lines: headLines } = headlineSize(ctx, headlineText, style.headlineFont, W - margin * 2, 3, headStart);
  ctx.fillStyle = style.ink;
  ctx.font = `700 ${headSize}px ${style.headlineFont}`;
  for (const line of headLines) {
    ctx.fillText(line, margin, cursorY + headSize * 0.5);
    cursorY += headSize * 1.12;
  }
  cursorY += W * 0.012;

  // ── Price + exact rating chip (only real data from the store source) ───────
  // Drawn on the product image's top-right (same placement as the video slide
  // pill) so it never collides with the headline/CTA layout below.
  const badgeParts: string[] = [];
  if (product.rating) badgeParts.push(`★ ${product.rating}`);
  if (product.price?.value) badgeParts.push(`${product.price.value}${product.price.currency ? ' ' + product.price.currency : ''}`);
  if (badgeParts.length > 0) {
    const priceText = badgeParts.join('  •  ');
    ctx.font = `600 ${Math.round(W * 0.036)}px Inter`;
    const pw = ctx.measureText(priceText).width + W * 0.06;
    const ph = W * 0.075;
    const chipX = margin + imgAreaW - pw - W * 0.03;
    const chipY = imgTop + W * 0.03;
    ctx.fillStyle = style.accent;
    roundRect(ctx, chipX, chipY, pw, ph, ph / 2);
    ctx.fill();
    ctx.fillStyle = style.accentInk;
    ctx.textBaseline = 'middle';
    ctx.fillText(priceText, chipX + W * 0.03, chipY + ph / 2 + 1);
    ctx.textBaseline = 'alphabetic';
  }

  // ── Highlights (verbatim from the website) — only lines that fit above the CTA
  const ctaH = W * 0.092;
  const ctaY = H - margin - ctaH - W * 0.12;
  const highlights = (opts.highlights ?? product.highlights).slice(0, 3);
  if (highlights.length > 0) {
    ctx.font = `500 ${Math.round(W * 0.032)}px ${style.bodyFont}`;
    outer: for (const h of highlights) {
      const lines = wrapText(ctx, `• ${h}`, W - margin * 2 - W * 0.02, 2);
      for (const line of lines) {
        if (cursorY + W * 0.048 > ctaY - W * 0.02) break outer;
        ctx.fillStyle = style.inkSoft;
        ctx.fillText(line, margin, cursorY + W * 0.028);
        cursorY += W * 0.048;
      }
    }
    cursorY += W * 0.015;
  }

  // ── CTA ────────────────────────────────────────────────────────────────────
  const ctaText = `Shop now → ${siteName}`;
  ctx.font = `600 ${Math.round(W * 0.038)}px Inter`;
  const ctaW = Math.min(W - margin * 2, ctx.measureText(ctaText).width + W * 0.1);
  ctx.fillStyle = style.accent;
  roundRect(ctx, margin, ctaY, ctaW, ctaH, ctaH / 2);
  ctx.fill();
  ctx.fillStyle = style.accentInk;
  ctx.fillText(ctaText, margin + W * 0.045, ctaY + ctaH * 0.66);

  // ── Footer: real URL ───────────────────────────────────────────────────────
  ctx.font = `500 ${Math.round(W * 0.028)}px Inter`;
  ctx.fillStyle = style.inkSoft;
  const urlText = config.ctaUrl || config.url || '';
  ctx.fillText(urlText.slice(0, 60), margin, H - margin * 0.7);

  const outDir = path.join(POSTER_DIR, opts.outDir);
  await fs.mkdir(outDir, { recursive: true });
  const fileName = `${opts.styleId}-${opts.formatId}.png`;
  const abs = path.join(outDir, fileName);
  await fs.writeFile(abs, canvas.toBuffer('image/png'));

  return {
    format: format.id,
    style: style.id,
    path: abs,
    relPath: path.join('posters', opts.outDir, fileName),
    width: W,
    height: H,
  };
}

export async function renderPosterSet(
  product: Product,
  config: WebsiteConfig,
  opts: { styleId: string; outDir: string; formats?: string[]; headline?: string; highlights?: string[]; backgroundBuffer?: Buffer },
): Promise<RenderedPoster[]> {
  const formats = opts.formats ?? POSTER_FORMATS.map((f) => f.id);
  const out: RenderedPoster[] = [];
  for (const formatId of formats) {
    out.push(
      await renderPoster(product, config, {
        styleId: opts.styleId,
        formatId,
        outDir: opts.outDir,
        headline: opts.headline,
        highlights: opts.highlights,
        backgroundBuffer: opts.backgroundBuffer,
      }),
    );
  }
  return out;
}
