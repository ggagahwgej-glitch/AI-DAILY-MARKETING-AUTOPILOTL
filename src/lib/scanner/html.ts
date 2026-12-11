import * as cheerio from 'cheerio';
import type { Product } from '../types';
import { absolutize } from './fetcher';

// ─────────────────────────────────────────────────────────────────────────────
// Fallback HTML extraction when no Schema.org data exists.
// Conservative: only surfaces information visibly present in the page.
// ─────────────────────────────────────────────────────────────────────────────

const PRICE_RE = /(?:[$₹€£¥]\s?\d[\d,]*(?:\.\d{1,2})?)|(?:\d[\d,]*(?:\.\d{1,2})?\s?(?:USD|INR|EUR|GBP|Rs\.?|₹))/;

function meta($: cheerio.CheerioAPI, ...keys: string[]): string | null {
  for (const key of keys) {
    const v =
      $(`meta[property="${key}"]`).attr('content')?.trim() ||
      $(`meta[name="${key}"]`).attr('content')?.trim() ||
      null;
    if (v) return v;
  }
  return null;
}

export function extractFromHtml(html: string, pageUrl: string): Product | null {
  const $ = cheerio.load(html);

  const name =
    meta($, 'og:title', 'twitter:title') ||
    $('h1').first().text().replace(/\s+/g, ' ').trim() ||
    $('title').first().text().replace(/\s+/g, ' ').trim() ||
    null;
  if (!name) return null;

  const description =
    meta($, 'og:description', 'description', 'twitter:description') ||
    $('meta[name="description"]').attr('content')?.trim() ||
    null;

  // Images: og:image first, then prominent content images
  const images = new Set<string>();
  const ogImg = meta($, 'og:image', 'twitter:image');
  if (ogImg) {
    const abs = absolutize(pageUrl, ogImg);
    if (abs) images.add(abs);
  }
  $('img').each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src') || '';
    const alt = ($(el).attr('alt') || '').toLowerCase();
    const cls = ($(el).attr('class') || '').toLowerCase();
    const likelyProduct =
      /product|item|gallery|main|hero|featured/.test(cls + ' ' + alt) ||
      /\/(products?|items?|media|images?|uploads?)\//.test(src);
    if (src && likelyProduct) {
      const abs = absolutize(pageUrl, src);
      if (abs && !/logo|icon|sprite|avatar|banner-promo|placeholder/i.test(abs)) images.add(abs);
    }
  });

  // Price: search visible text near product markers
  let price: Product['price'] = null;
  const priceEl = $('[class*="price" i], [id*="price" i], [itemprop="price"], .product-price, .sale-price').first();
  if (priceEl.length) {
    const t = priceEl.text().replace(/\s+/g, ' ').trim();
    const m = t.match(PRICE_RE);
    if (m) {
      const currency = /[$]/.test(m[0]) ? 'USD' : /[₹]|rs\.?/i.test(m[0]) ? 'INR' : /[€]/.test(m[0]) ? 'EUR' : /[£]/.test(m[0]) ? 'GBP' : null;
      price = { value: m[0].replace(/\s+/g, ''), currency };
    }
    const itemprop = $('[itemprop="price"]').attr('content');
    const cur = $('[itemprop="priceCurrency"]').attr('content');
    if (!price && itemprop) price = { value: itemprop, currency: cur ?? null };
  }
  if (!price) {
    const bodyText = $('body').text().replace(/\s+/g, ' ');
    const m = bodyText.match(PRICE_RE);
    if (m && m.index !== undefined && m.index < 4000) {
      price = { value: m[0].replace(/\s+/g, ''), currency: null };
    }
  }

  // Category from breadcrumbs
  let category: string | null = null;
  const crumbs = $('[class*="breadcrumb" i] a, nav[aria-label*="bread" i] a, .breadcrumb a');
  if (crumbs.length >= 2) {
    category = crumbs.eq(crumbs.length - 2).text().replace(/\s+/g, ' ').trim() || null;
  }
  if (!category) category = meta($, 'product:category', 'og:product:category');

  const availability =
    meta($, 'og:availability', 'product:availability') ||
    ($('[class*="stock" i], [class*="availability" i]').first().text().replace(/\s+/g, ' ').trim().slice(0, 60) || null);

  const brand = meta($, 'product:brand', 'og:brand') || $('[itemprop="brand"]').first().text().trim() || null;

  // Highlights: list items in the main/product area
  const highlights = new Set<string>();
  $('.product-description li, .product-highlights li, .features li, [class*="highlight" i] li, [class*="feature" i] li, main li').each((_, el) => {
    const t = $(el).text().replace(/\s+/g, ' ').trim();
    if (t.length >= 10 && t.length <= 160) highlights.add(t);
    if (highlights.size >= 6) return false;
    return undefined;
  });

  const missing: string[] = [];
  if (!description) missing.push('description');
  if (images.size === 0) missing.push('images');
  if (!price) missing.push('price');
  if (!category) missing.push('category');
  if (!availability) missing.push('availability');
  if (highlights.size === 0) missing.push('highlights');

  return {
    id: '',
    name: name.slice(0, 200),
    url: pageUrl,
    description: description ? description.slice(0, 1200) : null,
    price,
    category,
    images: [...images].slice(0, 8),
    highlights: [...highlights].slice(0, 6),
    availability,
    brand,
    scrapedAt: new Date().toISOString(),
    source: 'html',
    missing,
  };
}

export function detectSiteName(html: string, fallbackHost: string): string | null {
  const $ = cheerio.load(html);
  const og = meta($, 'og:site_name');
  if (og) return og.trim();
  const title = $('title').first().text().trim();
  if (title) {
    // "Products — Fyndora" / "Fyndora | Home" → take the branded segment
    const parts = title.split(/\s*[|–—\-·]\s*/).map((p) => p.trim()).filter(Boolean);
    const branded = parts.find((p) => p.toLowerCase() === fallbackHost.split('.')[0].toLowerCase()) ?? parts[parts.length - 1];
    if (branded && branded.length <= 40) return branded;
  }
  const h1 = $('h1').first().text().trim();
  if (h1 && h1.length <= 40) return h1;
  return null;
}

export interface ListingCandidate {
  url: string;
  text: string;
}

/** Find product-card links on a listing page. */
export function findProductLinks(html: string, pageUrl: string): ListingCandidate[] {
  const $ = cheerio.load(html);
  const out = new Map<string, ListingCandidate>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const abs = absolutize(pageUrl, href);
    if (!abs) return;
    try {
      const u = new URL(abs);
      if (!/^https?:$/.test(u.protocol)) return;
      u.hash = '';
      const path = u.pathname.toLowerCase();
      const looksLikeProduct =
        /\/(product|products|p|dp|item|shop)\/[^/]+/.test(path) ||
        /[?&](pid|product_id|id)=/.test(u.search.toLowerCase());
      if (!looksLikeProduct) return;
      const text = $(el).text().replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!out.has(u.toString())) out.set(u.toString(), { url: u.toString(), text });
    } catch {
      /* ignore */
    }
  });
  return [...out.values()];
}
