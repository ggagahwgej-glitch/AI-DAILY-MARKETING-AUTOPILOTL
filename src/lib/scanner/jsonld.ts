import * as cheerio from 'cheerio';
import type { Product, ScanMethod } from '../types';

// ─────────────────────────────────────────────────────────────────────────────
// Schema.org / JSON-LD product extraction (highest fidelity source).
// Never invents fields — anything absent is recorded in `missing`.
// ─────────────────────────────────────────────────────────────────────────────

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function textOf(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'string') {
    const t = v.replace(/\s+/g, ' ').trim();
    return t || null;
  }
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.name === 'string') return o.name.trim() || null;
    if (typeof o.value === 'string') return o.value.trim() || null;
    if (typeof o.value === 'number') return String(o.value);
    if (typeof o['@value'] === 'string') return o['@value'].trim() || null;
  }
  return null;
}

interface JsonLdProduct {
  raw: Record<string, unknown>;
  nodeType: string;
}

export function collectJsonLdProducts($: cheerio.CheerioAPI): JsonLdProduct[] {
  const out: JsonLdProduct[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const txt = $(el).contents().text();
    if (!txt.trim()) return;
    let data: unknown;
    try {
      data = JSON.parse(txt);
    } catch {
      return;
    }
    const nodes: unknown[] = [];
    const push = (n: unknown) => {
      if (n && typeof n === 'object') nodes.push(n);
    };
    if (Array.isArray(data)) data.forEach(push);
    else if (data && typeof data === 'object') {
      const d = data as Record<string, unknown>;
      if (Array.isArray(d['@graph'])) d['@graph'].forEach(push);
      else push(d);
    }
    for (const node of nodes) {
      const rec = node as Record<string, unknown>;
      const type = rec['@type'];
      const types = asArray(type).map((t) => String(t).toLowerCase());
      if (types.some((t) => t === 'product' || t === 'productgroup' || t.includes('product'))) {
        out.push({ raw: rec, nodeType: types.join(',') });
      }
    }
  });
  return out;
}

function extractImages(raw: Record<string, unknown>, base: string): string[] {
  const urls = new Set<string>();
  const add = (u: string | null) => {
    if (!u) return;
    try {
      const abs = new URL(u, base).toString();
      if (/^https?:/i.test(abs)) urls.add(abs);
    } catch {
      /* skip invalid */
    }
  };
  for (const img of asArray(raw.image)) {
    if (typeof img === 'string') add(img);
    else if (img && typeof img === 'object') {
      const o = img as Record<string, unknown>;
      add(textOf(o.url) ?? textOf(o.contentUrl) ?? null);
    }
  }
  return [...urls];
}

function extractPrice(raw: Record<string, unknown>): Product['price'] {
  const offers = asArray(raw.offers);
  for (const offer of offers) {
    if (!offer || typeof offer !== 'object') continue;
    const o = offer as Record<string, unknown>;
    const price = textOf(o.price) ?? textOf(o.lowPrice);
    if (price) {
      return { value: price, currency: textOf(o.priceCurrency) };
    }
    const spec = textOf(o.priceSpecification);
    if (spec) return { value: spec, currency: textOf(o.priceCurrency) };
  }
  // Some sites put price directly on the Product node
  const direct = textOf(raw.price);
  if (direct) return { value: direct, currency: textOf(raw.priceCurrency) };
  return null;
}

function extractHighlights(raw: Record<string, unknown>, description: string | null): string[] {
  const out: string[] = [];
  for (const key of ['additionalProperty', 'hasFeature']) {
    for (const feat of asArray(raw[key])) {
      if (feat && typeof feat === 'object') {
        const f = feat as Record<string, unknown>;
        const name = textOf(f.name) ?? textOf(f.propertyID) ?? textOf(f);
        const val = textOf(f.value);
        if (name && val) out.push(`${name}: ${val}`);
        else if (name) out.push(name);
      } else {
        const t = textOf(feat);
        if (t) out.push(t);
      }
    }
  }
  if (out.length === 0 && description) {
    // Use factual bullet-like lines from the description verbatim (no rewriting = no invention)
    for (const line of description.split(/\n|•|·|\|/)) {
      const t = line.replace(/\s+/g, ' ').trim();
      if (t.length >= 12 && t.length <= 140) out.push(t);
      if (out.length >= 4) break;
    }
  }
  return [...new Set(out)].slice(0, 6);
}

export function productFromJsonLd(raw: Record<string, unknown>, pageUrl: string, source: ScanMethod): Product | null {
  const name = textOf(raw.name);
  if (!name) return null;
  const description = textOf(raw.description);
  const images = extractImages(raw, pageUrl);
  const price = extractPrice(raw);
  const brand = textOf(raw.brand) ?? null;
  const category =
    textOf(raw.category) ??
    textOf((raw['@type'] as unknown) ?? null) ??
    null;
  const availabilityRaw = textOf(asArray(raw.offers)[0] as unknown) ?? null;
  const availability = availabilityRaw && /instock|outofstock|preorder|discontinued/i.test(availabilityRaw)
    ? availabilityRaw.replace(/^https?:\/\/schema\.org\//i, '')
    : textOf((asArray(raw.offers)[0] as Record<string, unknown> | undefined)?.availability ?? null)?.replace(
        /^https?:\/\/schema\.org\//i,
        '',
      ) ?? null;

  const highlights = extractHighlights(raw, description);
  const rawCanonical = textOf(raw.url) ?? pageUrl;
  let canonical = pageUrl;
  try {
    canonical = new URL(rawCanonical, pageUrl).toString();
  } catch {
    canonical = pageUrl;
  }

  const missing: string[] = [];
  if (!description) missing.push('description');
  if (images.length === 0) missing.push('images');
  if (!price) missing.push('price');
  if (!category || category.toLowerCase() === 'product') missing.push('category');
  if (!availability) missing.push('availability');
  if (highlights.length === 0) missing.push('highlights');

  return {
    id: '',
    name,
    url: canonical,
    description,
    price,
    category: category && category.toLowerCase() !== 'product' ? category : null,
    images,
    highlights,
    availability,
    brand,
    scrapedAt: new Date().toISOString(),
    source,
    missing,
  };
}

export function findJsonLdProducts($: cheerio.CheerioAPI, pageUrl: string): Product[] {
  const out: Product[] = [];
  for (const { raw } of collectJsonLdProducts($)) {
    const p = productFromJsonLd(raw, pageUrl, 'jsonld');
    if (p) out.push(p);
  }
  return out;
}
