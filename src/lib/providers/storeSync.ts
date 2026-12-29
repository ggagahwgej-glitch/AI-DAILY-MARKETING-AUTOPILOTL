/**
 * Store data sync — binds the EXACT price, EXACT star rating, listing time
 * (`updated_at`), and product metadata from the Machiavelli store data source
 * (the Google-Sheet-backed https://machiavelli-in.vercel.app/api/products feed)
 * onto the local product catalogue.
 *
 * The feed URL resolves from:
 *   1. Explicit `storeUrl` argument (from connected `db.website.url`)
 *   2. Saved `MACHIAVELLI_API_URL` from Settings → Connections
 *   3. Environment fallback, then https://machiavelli-in.vercel.app/api/products
 *
 * Cache TTL matches Machiavelli's own 60-second cache so newly listed products
 * are detected promptly. When `force: true` is passed, we bypass the local
 * cache AND pass `?refresh=1` to Machiavelli's API to bypass its server/CDN
 * cache too.
 */

import fs from 'fs/promises';
import path from 'path';
import type { Product } from '../types';
import { resolveRuntimeSecret } from '../secretStore';

export const DEFAULT_STORE_ORIGIN = 'https://machiavelli-in.vercel.app';
const DEFAULT_STORE_API = `${DEFAULT_STORE_ORIGIN}/api/products`;
const CACHE_PATH = path.join(process.cwd(), 'data', 'cache', 'store-catalog.json');
const CACHE_TTL_MS = 60 * 1000; // 60s — matches Machiavelli /api/products cache TTL

export interface StoreProduct {
  id?: string | number;
  name?: string;
  price?: string;
  numericPrice?: number;
  originalPrice?: string;
  rating?: string | number;
  link?: string;
  url?: string;
  store?: string;
  retailer?: string;
  category?: string;
  collection?: string;
  details?: string;
  images?: string[];
  active?: boolean;
  updated_at?: string;
  featured?: boolean;
  delivery?: string;
  payment?: string;
  badge?: string;
}

export interface StoreCatalogMeta {
  items: StoreProduct[];
  source: 'google-sheets' | 'fallback-cache' | 'custom-url' | 'unknown' | 'error';
  lastUpdated: string | null;
  totalActive: number;
  totalInactive: number;
  apiUrl: string;
  storeOrigin: string;
  error: string | null;
  fromCache: boolean;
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

/** Derive Machiavelli's /api/products endpoint and origin from a store URL. */
export async function resolveStoreEndpoint(storeUrl?: string | null): Promise<{ apiUrl: string; storeOrigin: string; apiKey?: string }> {
  const runtimeApiUrl = await resolveRuntimeSecret('MACHIAVELLI_API_URL');
  const apiKey = await resolveRuntimeSecret('MACHIAVELLI_API_KEY') ?? undefined;
  const raw = (storeUrl ?? '').trim();
  if (raw) {
    try {
      const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
      const origin = parsed.origin;
      // A runtime override is honored only for the same host. Otherwise the
      // connected website URL determines the feed, so domain changes work.
      if (runtimeApiUrl) {
        try {
          const runtimeUrl = new URL(runtimeApiUrl);
          if (runtimeUrl.origin === origin) return { apiUrl: runtimeApiUrl, storeOrigin: origin, apiKey };
        } catch {
          /* ignore malformed runtime override */
        }
      }
      return { apiUrl: `${origin}/api/products`, storeOrigin: origin, apiKey };
    } catch {
      /* fall through to defaults */
    }
  }
  const apiUrl = runtimeApiUrl || DEFAULT_STORE_API;
  try {
    const parsed = new URL(apiUrl);
    return { apiUrl, storeOrigin: parsed.origin, apiKey };
  } catch {
    return { apiUrl: DEFAULT_STORE_API, storeOrigin: DEFAULT_STORE_ORIGIN, apiKey };
  }
}

/**
 * Normalize an ISO or date-like `updated_at` value from Machiavelli's CSV.
 * Returns null if missing/unparseable — never invents a timestamp.
 */
export function parseStoreTimestamp(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Date-only strings like "2026-12-27" are valid ISO dates.
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

/**
 * Fetch the live Machiavelli store catalog WITH full feed metadata (`source`,
 * `lastUpdated`, `totalActive`, `totalInactive`). Never throws.
 */
export async function fetchStoreCatalogMeta(opts: {
  force?: boolean;
  storeUrl?: string | null;
} = {}): Promise<StoreCatalogMeta> {
  const { apiUrl, storeOrigin, apiKey } = await resolveStoreEndpoint(opts.storeUrl);
  const force = Boolean(opts.force);

  // Check local 60s cache ONLY when not forcing a fresh check AND URL matches.
  if (!force) {
    try {
      const raw = await fs.readFile(CACHE_PATH, 'utf8').catch(() => null);
      if (raw) {
        const cached = JSON.parse(raw) as Partial<StoreCatalogMeta> & { at?: number };
        if (
          typeof cached.at === 'number' &&
          Date.now() - cached.at < CACHE_TTL_MS &&
          cached.apiUrl === apiUrl &&
          Array.isArray(cached.items) &&
          cached.items.length > 0
        ) {
          return {
            items: cached.items,
            source: (cached.source as StoreCatalogMeta['source']) ?? 'unknown',
            lastUpdated: cached.lastUpdated ?? null,
            totalActive: cached.totalActive ?? cached.items.length,
            totalInactive: cached.totalInactive ?? 0,
            apiUrl,
            storeOrigin,
            error: cached.error ?? null,
            fromCache: true,
          };
        }
      }
    } catch {
      /* fall through to fresh fetch */
    }
  }

  // Append ?refresh=1 on forced checks so Machiavelli bypasses its own 60s
  // server/CDN cache and pulls fresh rows directly from Google Sheets.
  const fetchUrl = force
    ? `${apiUrl}${apiUrl.includes('?') ? '&' : '?'}refresh=1&_ts=${Date.now()}`
    : apiUrl;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(fetchUrl, {
        signal: AbortSignal.timeout(20000),
        cache: 'no-store',
        headers: {
          accept: 'application/json',
          'user-agent': 'Mozilla/5.0 (compatible; AIDailyMarketingMonitor/2.0)',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
      });
      if (!res.ok) {
        lastFetchError = `HTTP ${res.status} from ${apiUrl}`;
        continue;
      }
      const body = (await res.json()) as {
        products?: StoreProduct[];
        source?: string;
        lastUpdated?: string;
        totalActive?: number;
        totalInactive?: number;
        error?: string;
      } | StoreProduct[];

      const isObj = !Array.isArray(body) && body !== null && typeof body === 'object';
      const items = Array.isArray(body) ? body : Array.isArray(body?.products) ? body.products : [];
      const rawSource = isObj ? body.source : undefined;
      const source: StoreCatalogMeta['source'] =
        rawSource === 'google-sheets' || rawSource === 'fallback-cache' || rawSource === 'custom-url'
          ? rawSource
          : 'unknown';
      const lastUpdated = isObj ? parseStoreTimestamp(body.lastUpdated) ?? body.lastUpdated ?? null : null;
      const totalActive = isObj && typeof body.totalActive === 'number' ? body.totalActive : items.length;
      const totalInactive = isObj && typeof body.totalInactive === 'number' ? body.totalInactive : 0;
      const feedError = isObj && typeof body.error === 'string' ? body.error : null;

      if (items.length > 0) {
        // Cache is a nicety — never let it fail the fetch (Vercel's /var/task is
        // read-only, so this write throws there; the live feed still succeeds).
        try {
          await fs.mkdir(path.dirname(CACHE_PATH), { recursive: true });
          await fs.writeFile(
            CACHE_PATH,
            JSON.stringify({
              at: Date.now(),
              apiUrl,
              source,
              lastUpdated,
              totalActive,
              totalInactive,
              error: feedError,
              items,
            }),
          );
        } catch {
          /* read-only FS — skip cache */
        }
        lastFetchError = source === 'fallback-cache' ? (feedError || 'Machiavelli served fallback-cache') : null;
        return {
          items,
          source,
          lastUpdated,
          totalActive,
          totalInactive,
          apiUrl,
          storeOrigin,
          error: feedError,
          fromCache: false,
        };
      }
      lastFetchError = feedError || `Empty product list from ${apiUrl}`;
    } catch (err) {
      lastFetchError = String(err);
    }
  }

  return {
    items: [],
    source: 'error',
    lastUpdated: null,
    totalActive: 0,
    totalInactive: 0,
    apiUrl,
    storeOrigin,
    error: lastFetchError,
    fromCache: false,
  };
}

/** Fetch the store catalog (60s cached). Returns [] on any failure — never throws. */
export async function fetchStoreCatalog(opts?: { force?: boolean; storeUrl?: string | null }): Promise<StoreProduct[]> {
  const meta = await fetchStoreCatalogMeta(opts);
  return meta.items;
}

/**
 * Bind exact price, rating, and listing metadata from the store catalog onto
 * products. Returns a NEW product array; unmatched products keep their crawled
 * values.
 */
export async function syncProductData(
  products: Product[],
  opts?: { force?: boolean; storeUrl?: string | null },
): Promise<{ products: Product[]; matched: number }> {
  const meta = await fetchStoreCatalogMeta(opts);
  const items = meta.items;
  if (items.length === 0) return { products, matched: 0 };

  const byStoreId = new Map<string, StoreProduct>();
  const byUrl = new Map<string, StoreProduct>();
  const byName = new Map<string, StoreProduct>();
  const byNamePrefix = new Map<string, StoreProduct>();
  for (const it of items) {
    if (it.id !== undefined && it.id !== null && String(it.id).trim() !== '') {
      byStoreId.set(String(it.id).trim(), it);
    }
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
      (p.storeId ? byStoreId.get(String(p.storeId).trim()) : undefined) ??
      (p.url ? byUrl.get(normUrl(p.url)) : undefined) ??
      byName.get(normName(p.name)) ??
      byNamePrefix.get(normName(p.name).slice(0, 36));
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
    const storeId = hit.id !== undefined && hit.id !== null && String(hit.id).trim() !== ''
      ? String(hit.id).trim()
      : p.storeId ?? null;
    const listedAt = parseStoreTimestamp(hit.updated_at) ?? p.listedAt ?? null;
    return {
      ...p,
      storeId,
      productPageUrl: storeId ? `${meta.storeOrigin}/product/${encodeURIComponent(storeId)}` : p.productPageUrl ?? null,
      price: priceVal ? { value: priceVal, currency: null } : p.price,
      originalPrice: hit.originalPrice?.trim() || p.originalPrice || null,
      rating: ratingVal,
      listedAt,
      collection: hit.collection?.trim() || p.collection || null,
      badge: hit.badge?.trim() || p.badge || null,
      delivery: hit.delivery?.trim() || p.delivery || null,
      featured: typeof hit.featured === 'boolean' ? hit.featured : p.featured,
      syncedFrom: meta.source === 'fallback-cache' ? 'machiavelli-fallback-cache' : 'machiavelli-store-api',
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
