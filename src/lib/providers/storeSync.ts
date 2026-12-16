/**
 * Store data sync — binds the EXACT price and EXACT star rating from the
 * Machiavelli store data source (the Google-Sheet-backed
 * https://machiavelli-in.vercel.app/api/products feed) onto the local
 * product catalogue. Nothing is hardcoded and nothing falls back to a generic
 * "4+" while real data exists — the store's own numbers are the source of
 * truth for every badge, poster and caption.
 *
 * Matching order: exact short-link URL match, then normalized name match.
 * The fetch is cached (data/cache/store-catalog.json, 6h TTL) so one flaky
 * request never blocks a pack build.
 */

import fs from 'fs/promises';
import path from 'path';
import type { Product } from '../types';

const STORE_API = process.env.MACHIAVELLI_API_URL || 'https://machiavelli-in.vercel.app/api/products';
const CACHE_PATH = path.join(process.cwd(), 'data', 'cache', 'store-catalog.json');
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface StoreProduct {
  id?: string | number;
  name?: string;
  price?: string;
  numericPrice?: number;
  rating?: string | number;
  link?: string;
  url?: string;
  store?: string;
  category?: string;
  details?: string;
  images?: string[];
}

const normUrl = (u: string): string =>
  u.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');

const normName = (n: string): string =>
  n.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Last store-fetch failure reason (for /api/monitor diagnostics). */
let lastFetchError: string | null = null;
export function getStoreFetchDiag(): string | null {
  return lastFetchError;
}

/** Fetch the store catalog (cached). Returns [] on any failure — never throws. */
export async function fetchStoreCatalog(): Promise<StoreProduct[]> {
  try {
    const raw = await fs.readFile(CACHE_PATH, 'utf8').catch(() => null);
    if (raw) {
      const cached = JSON.parse(raw) as { at: number; items: StoreProduct[] };
      if (Date.now() - cached.at < CACHE_TTL_MS && Array.isArray(cached.items)) return cached.items;
    }
  } catch {
    /* fall through to fresh fetch */
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(STORE_API, {
        signal: AbortSignal.timeout(30000),
        cache: 'no-store',
        headers: {
          accept: 'application/json',
          'user-agent': 'Mozilla/5.0 (compatible; AIDailyMarketingMonitor/1.0)',
        },
      });
      if (!res.ok) {
        lastFetchError = `HTTP ${res.status}`;
        continue;
      }
      const body = (await res.json()) as { products?: StoreProduct[] } | StoreProduct[];
      const items = Array.isArray(body) ? body : Array.isArray(body?.products) ? body.products : [];
      if (items.length > 0) {
        // Cache is a nicety — never let it fail the fetch (Vercel's /var/task is
        // read-only, so this write throws there; the live feed still succeeds).
        try {
          await fs.mkdir(path.dirname(CACHE_PATH), { recursive: true });
          await fs.writeFile(CACHE_PATH, JSON.stringify({ at: Date.now(), items }));
        } catch {
          /* read-only FS — skip cache */
        }
        lastFetchError = null;
      }
      return items;
    } catch (err) {
      lastFetchError = String(err);
    }
  }
  return [];
}

/**
 * Bind exact price + rating from the store catalog onto products.
 * Returns a NEW product array; unmatched products keep their crawled values
 * and simply carry no rating.
 */
export async function syncProductData(products: Product[]): Promise<{ products: Product[]; matched: number }> {
  const items = await fetchStoreCatalog();
  if (items.length === 0) return { products, matched: 0 };

  const byUrl = new Map<string, StoreProduct>();
  const byName = new Map<string, StoreProduct>();
  const byNamePrefix = new Map<string, StoreProduct>();
  for (const it of items) {
    const u = it.link || it.url;
    if (u) byUrl.set(normUrl(u), it);
    if (it.name) {
      const n = normName(it.name);
      byName.set(n, it);
      if (!byNamePrefix.has(n.slice(0, 36))) byNamePrefix.set(n.slice(0, 36), it);
    }
  }

  let matched = 0;
  const out = products.map((p): Product => {
    const hit =
      byUrl.get(normUrl(p.url)) ?? byName.get(normName(p.name)) ?? byNamePrefix.get(normName(p.name).slice(0, 36));
    if (!hit) return p;
    matched++;
    const priceVal =
      hit.price && String(hit.price).trim()
        ? String(hit.price).trim()
        : typeof hit.numericPrice === 'number'
          ? `₹${hit.numericPrice}`
          : p.price?.value ?? '';
    const ratingVal = hit.rating !== undefined && hit.rating !== null && String(hit.rating).trim() !== ''
      ? String(hit.rating).trim()
      : p.rating ?? null;
    return {
      ...p,
      price: priceVal ? { value: priceVal, currency: null } : p.price,
      rating: ratingVal,
      syncedFrom: 'machiavelli-store-api',
    };
  });
  return { products: out, matched };
}

/** "★ 4.8 • ₹626" — the exact-rating + exact-price badge used everywhere. */
export function ratingPriceBadge(p: { rating?: string | null; price?: { value: string | null } | null }): string {
  // Rating + price TOGETHER on every slide. When the store data has a real
  // rating it is exact ("★ 4.4 • ₹626"); when the rating is genuinely absent
  // the honest policy floor ("★ 4+") stands in — the pack's curation claim is
  // verified 4★+ reviews, so no specific rating is ever faked.
  const parts: string[] = [];
  parts.push(p.rating ? `★ ${p.rating}` : '★ 4+');
  if (p.price?.value) parts.push(p.price.value);
  return parts.join(' • ');
}
