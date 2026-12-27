/**
 * Agentic Machiavelli store monitor + unique-visitor tracking.
 *
 * Monitor: watches the live store feed (/api/products) and detects what the
 * owner changed — new products (with exact Machiavelli `updated_at` listing
 * timestamp + firstDetectedAt), price moves, rating changes, name updates, and
 * delisted/relisted items.
 *
 * Safety: when Machiavelli serves `source: 'fallback-cache'` (e.g. temporary
 * Google Sheets timeout), we DO NOT delist real store products — we report
 * `lastStatus: 'fallback'` honestly and wait for the next live sync.
 *
 * Visitors: first-party cookie uuid → UNIQUE people, not page views.
 */

import { readDB, updateDB, log } from './store';
import {
  DEFAULT_STORE_ORIGIN,
  fetchStoreCatalogMeta,
  parseStoreTimestamp,
  type StoreProduct,
} from './providers/storeSync';
import type { Database, MonitorState, Product, StoreEvent, VisitEvent, VisitorStats } from './types';

const MONITOR_TTL_MS = 60 * 1000; // LIVE-TIME store awareness — re-check the feed every 60s
const MAX_STORE_EVENTS = 80;
const MAX_VISIT_EVENTS = 400;
export const NEW_PRODUCT_WINDOW_MS = 14 * 24 * 3600 * 1000; // 14-day queue window for newly listed products

const normUrl = (u: string): string =>
  u.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
const normName = (n: string): string => n.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const normStoreId = (id: string | number | null | undefined): string =>
  id !== undefined && id !== null ? String(id).trim() : '';
const slugify = (n: string): string =>
  n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

function priceString(item: StoreProduct): string {
  if (item.price && String(item.price).trim()) return String(item.price).trim();
  if (typeof item.numericPrice === 'number' && Number.isFinite(item.numericPrice)) return `₹${item.numericPrice}`;
  return '';
}

function ratingString(item: StoreProduct): string | null {
  if (item.rating !== undefined && item.rating !== null && String(item.rating).trim() !== '') {
    return String(item.rating).trim();
  }
  return null;
}

/** Feed images may be absolute or store-relative ("/products/…") — normalize both. */
function feedImages(item: StoreProduct, storeOrigin: string): string[] {
  const origin = (storeOrigin || DEFAULT_STORE_ORIGIN).replace(/\/+$/, '');
  return (item.images ?? [])
    .filter((u): u is string => typeof u === 'string' && u.trim() !== '')
    .map((u) => (u.startsWith('http') ? u : `${origin}${u.startsWith('/') ? '' : '/'}${u}`))
    .slice(0, 6);
}

function productPageFor(storeId: string, storeOrigin: string): string | null {
  if (!storeId) return null;
  const origin = (storeOrigin || DEFAULT_STORE_ORIGIN).replace(/\/+$/, '');
  return `${origin}/product/${encodeURIComponent(storeId)}`;
}

function mapFeedProduct(item: StoreProduct, storeOrigin: string, now: string, existingId?: string): Product {
  const name = (item.name ?? 'Untitled product').trim() || 'Untitled product';
  const priceVal = priceString(item);
  const storeId = normStoreId(item.id) || null;
  const listedAt = parseStoreTimestamp(item.updated_at);
  const missing: string[] = [];
  if (!item.details) missing.push('description');
  if (!priceVal) missing.push('price');
  if (!item.category) missing.push('category');
  const imgs = feedImages(item, storeOrigin);
  if (imgs.length === 0) missing.push('images');

  return {
    id: existingId ?? `mch-${slugify(name) || storeId || Date.now().toString(36)}`,
    storeId,
    productPageUrl: storeId ? productPageFor(storeId, storeOrigin) : null,
    name,
    url: item.link || item.url || (storeId ? productPageFor(storeId, storeOrigin) ?? '' : ''),
    description: item.details ?? '',
    price: priceVal ? { value: priceVal, currency: null } : null,
    originalPrice: item.originalPrice?.trim() || null,
    category: item.category ?? null,
    collection: item.collection?.trim() || null,
    images: imgs,
    highlights: [],
    availability: item.active === false ? 'out of stock' : null,
    brand: item.store ?? item.retailer ?? null,
    badge: item.badge?.trim() || null,
    delivery: item.delivery?.trim() || null,
    featured: typeof item.featured === 'boolean' ? item.featured : undefined,
    rating: ratingString(item),
    syncedFrom: 'machiavelli-store-api',
    listedAt,
    firstDetectedAt: now,
    scrapedAt: now,
    source: 'monitor',
    missing,
    lastSeenInFeedAt: now,
    delistedAt: null,
  };
}

function diffDetail(p: Product, item: StoreProduct): string | null {
  const bits: string[] = [];
  const feedPrice = priceString(item) || null;
  if (feedPrice && p.price?.value && feedPrice !== p.price.value) {
    bits.push(`${p.price.value} → ${feedPrice}`);
  }
  const feedRating = ratingString(item);
  if (feedRating && (p.rating ?? null) !== feedRating) {
    bits.push(`★ ${p.rating ?? '—'} → ★ ${feedRating}`);
  }
  if (item.name && p.name && normName(item.name) !== normName(p.name)) {
    bits.push(`name updated: ${item.name.trim()}`);
  }
  return bits.length > 0 ? bits.join(' · ') : null;
}

function emptyMonitor(): MonitorState {
  return {
    lastRunAt: null,
    lastStatus: 'never',
    feedSource: null,
    feedLastUpdated: null,
    apiUrl: null,
    storeOrigin: DEFAULT_STORE_ORIGIN,
    feedCount: 0,
    totalInactive: 0,
    trackedCount: 0,
    added: 0,
    updated: 0,
    delisted: 0,
    lastWebhookAt: null,
    lastError: null,
  };
}

/**
 * Queued newly listed Machiavelli products that have NOT yet been turned into
 * a video/promotion. Ordered newest-first so the AI picks them immediately.
 */
export interface NewProductQueueItem {
  id: string;
  storeId: string | null;
  name: string;
  price: string | null;
  rating: string | null;
  category: string | null;
  listedAt: string | null;
  firstDetectedAt: string | null;
  detectedAt: string;
  productPageUrl: string | null;
  url: string;
  eventType: 'added' | 'relisted';
}

export function getUnpromotedNewProducts(
  db: Database,
  opts: { windowMs?: number; excludeIds?: Set<string> } = {},
): NewProductQueueItem[] {
  const windowMs = opts.windowMs ?? NEW_PRODUCT_WINDOW_MS;
  const now = Date.now();
  const promoted = new Set<string>();
  for (const r of db.promotions ?? []) {
    if (r.status !== 'rejected') promoted.add(r.productId);
  }
  // Also skip products already recorded in the append-only served history.
  for (const id of db.servedProductIds ?? []) promoted.add(id);

  const byEvent = new Map<string, StoreEvent>();
  for (const e of db.storeEvents ?? []) {
    if (e.type !== 'added' && e.type !== 'relisted') continue;
    const age = now - new Date(e.at).getTime();
    if (!Number.isFinite(age) || age > windowMs) continue;
    if (!byEvent.has(e.productId)) byEvent.set(e.productId, e);
  }

  const items: NewProductQueueItem[] = [];
  for (const [productId, ev] of byEvent) {
    if (promoted.has(productId)) continue;
    if (opts.excludeIds?.has(productId)) continue;
    const prod = db.products.find((p) => p.id === productId);
    if (!prod || prod.delistedAt) continue;
    items.push({
      id: prod.id,
      storeId: prod.storeId ?? ev.storeId ?? null,
      name: prod.name,
      price: prod.price?.value ?? null,
      rating: prod.rating ?? null,
      category: prod.category ?? null,
      listedAt: prod.listedAt ?? ev.listedAt ?? null,
      firstDetectedAt: prod.firstDetectedAt ?? ev.at,
      detectedAt: ev.at,
      productPageUrl: prod.productPageUrl ?? null,
      url: prod.url,
      eventType: ev.type === 'relisted' ? 'relisted' : 'added',
    });
  }

  // Newest listed/detected first so fresh Machiavelli arrivals jump the queue.
  return items.sort((a, b) => {
    const ta = Date.parse(a.listedAt || a.firstDetectedAt || a.detectedAt) || 0;
    const tb = Date.parse(b.listedAt || b.firstDetectedAt || b.detectedAt) || 0;
    return tb - ta;
  });
}

/** True when a product was detected or listed on Machiavelli recently. */
export function isProductFreshNew(p: Product, windowMs = 7 * 24 * 3600 * 1000): boolean {
  const now = Date.now();
  const ts = parseStoreTimestamp(p.firstDetectedAt) ?? parseStoreTimestamp(p.listedAt);
  if (!ts) return false;
  const age = now - Date.parse(ts);
  return age >= 0 && age <= windowMs;
}

/**
 * One monitoring pass over the live Machiavelli store feed. Never throws;
 * returns the current monitor state, newest events, and unpromoted new queue.
 */
export async function runStoreMonitor(
  force = false,
  opts: { via?: 'poll' | 'webhook' | 'cron' } = {},
): Promise<{
  monitor: MonitorState;
  events: StoreEvent[];
  newEvents: StoreEvent[];
  newProductsQueue: NewProductQueueItem[];
}> {
  const via = opts.via ?? 'poll';
  try {
    const db0 = await readDB();
    const prev = db0.monitor ?? emptyMonitor();
    if (
      !force &&
      prev.lastRunAt &&
      Date.now() - new Date(prev.lastRunAt).getTime() < MONITOR_TTL_MS
    ) {
      return {
        monitor: prev,
        events: (db0.storeEvents ?? []).slice(0, 20),
        newEvents: [],
        newProductsQueue: getUnpromotedNewProducts(db0),
      };
    }

    const meta = await fetchStoreCatalogMeta({ force, storeUrl: db0.website?.url });
    const now = new Date().toISOString();

    if (meta.items.length === 0) {
      const monitor: MonitorState = {
        ...prev,
        lastRunAt: now,
        lastStatus: 'unreachable',
        feedSource: meta.source === 'error' ? 'unknown' : meta.source,
        apiUrl: meta.apiUrl,
        storeOrigin: meta.storeOrigin,
        lastWebhookAt: via === 'webhook' ? now : prev.lastWebhookAt ?? null,
        lastError: meta.error ?? 'Empty feed response',
      };
      await updateDB((db) => {
        db.monitor = monitor;
      });
      return {
        monitor,
        events: (db0.storeEvents ?? []).slice(0, 20),
        newEvents: [],
        newProductsQueue: getUnpromotedNewProducts(db0),
      };
    }

    // Filter out explicitly inactive items if the feed ever includes them.
    const items = meta.items.filter((it) => it.active !== false);
    const isFallback = meta.source === 'fallback-cache';

    // Index existing product pool by storeId, normalized URL, and normalized name.
    const byStoreId = new Map<string, Product>();
    const byUrl = new Map<string, Product>();
    const byName = new Map<string, Product>();
    for (const p of db0.products) {
      if (p.storeId) byStoreId.set(normStoreId(p.storeId), p);
      if (p.url) byUrl.set(normUrl(p.url), p);
      byName.set(normName(p.name), p);
    }

    const newEvents: StoreEvent[] = [];
    const touched = new Map<string, Product>();
    let added = 0;
    let updated = 0;
    let delistedCount = 0;

    for (const item of items) {
      const sid = normStoreId(item.id);
      const link = item.link || item.url || '';
      const hit =
        (sid ? byStoreId.get(sid) : undefined) ??
        (link ? byUrl.get(normUrl(link)) : undefined) ??
        (item.name ? byName.get(normName(item.name)) : undefined);

      if (!hit) {
        if (!item.name) continue;
        // Never treat fallback sample rows as newly listed real products!
        if (isFallback) continue;

        const fresh = mapFeedProduct(item, meta.storeOrigin, now);
        // keep ids unique
        let id = fresh.id;
        let n = 2;
        while (db0.products.some((p) => p.id === id) || touched.has(id)) {
          id = `${fresh.id}-${n++}`;
        }
        fresh.id = id;
        touched.set(id, fresh);
        added++;

        // Same event never recorded twice within 1h (concurrent monitor passes race).
        const dupAdd = (db0.storeEvents ?? []).some(
          (e) =>
            e.type === 'added' &&
            (e.productId === id || (sid && e.storeId === sid)) &&
            Date.now() - new Date(e.at).getTime() < 3600 * 1000,
        );
        if (!dupAdd) {
          const listedNote = fresh.listedAt
            ? ` · listed ${fresh.listedAt.slice(0, 10)}`
            : '';
          newEvents.push({
            at: now,
            type: 'added',
            productId: id,
            storeId: fresh.storeId ?? null,
            productName: fresh.name,
            listedAt: fresh.listedAt ?? null,
            via,
            detail: `new product live on Machiavelli${fresh.price?.value ? ` · ${fresh.price.value}` : ''}${fresh.rating ? ` · ★ ${fresh.rating}` : ''}${listedNote}`,
          });
        }
        continue;
      }

      const detail = diffDetail(hit, item);
      const feedImgs = feedImages(item, meta.storeOrigin);
      const needsMedia = (hit.images?.length ?? 0) === 0 && feedImgs.length > 0;
      const needsDesc = !hit.description && Boolean(item.details);
      const storeId = sid || hit.storeId || null;
      const listedAt = parseStoreTimestamp(item.updated_at) ?? hit.listedAt ?? null;
      const productPageUrl = storeId
        ? productPageFor(storeId, meta.storeOrigin)
        : hit.productPageUrl ?? null;

      // RELISTED — product vanished from the live store feed earlier and is BACK.
      const wasDelisted = Boolean(hit.delistedAt) && !isFallback;
      const seenNow: Product = {
        ...hit,
        storeId,
        productPageUrl,
        listedAt,
        originalPrice: item.originalPrice?.trim() || hit.originalPrice || null,
        collection: item.collection?.trim() || hit.collection || null,
        badge: item.badge?.trim() || hit.badge || null,
        delivery: item.delivery?.trim() || hit.delivery || null,
        featured: typeof item.featured === 'boolean' ? item.featured : hit.featured,
        syncedFrom: isFallback ? hit.syncedFrom ?? 'machiavelli-fallback-cache' : 'machiavelli-store-api',
        lastSeenInFeedAt: isFallback ? hit.lastSeenInFeedAt ?? null : now,
        delistedAt: wasDelisted ? null : hit.delistedAt ?? null,
      };

      if (wasDelisted) {
        touched.set(seenNow.id, seenNow);
        const dupRe = (db0.storeEvents ?? []).some(
          (e) => e.type === 'relisted' && e.productId === seenNow.id && Date.now() - new Date(e.at).getTime() < 3600 * 1000,
        );
        if (!dupRe) {
          newEvents.push({
            at: now,
            type: 'relisted',
            productId: seenNow.id,
            storeId,
            productName: seenNow.name,
            listedAt,
            via,
            detail: 'wapas store par aa gaya',
          });
        }
        updated++;
      } else {
        touched.set(seenNow.id, seenNow);
      }

      if (detail || needsMedia || needsDesc) {
        const feedPrice = priceString(item) || hit.price?.value || null;
        const feedRating = ratingString(item) ?? hit.rating ?? null;
        const nextName = item.name?.trim() || seenNow.name;
        const next: Product = {
          ...seenNow,
          name: nextName,
          url: link || seenNow.url,
          price: feedPrice ? { value: feedPrice, currency: null } : hit.price,
          rating: feedRating,
          // Backfill media/description silently — eligibility gate needs images.
          images: (hit.images?.length ?? 0) > 0 ? hit.images : feedImgs,
          description: hit.description || item.details || '',
          scrapedAt: now,
        };
        touched.set(next.id, next);
        if (detail && !isFallback) {
          updated++;
          const dupUpd = (db0.storeEvents ?? []).some(
            (e) => e.type === 'updated' && e.productId === next.id && e.detail === detail && Date.now() - new Date(e.at).getTime() < 3600 * 1000,
          );
          if (!dupUpd) {
            newEvents.push({
              at: now,
              type: 'updated',
              productId: next.id,
              storeId,
              productName: next.name,
              listedAt,
              via,
              detail,
            });
          }
        }
      }
    }

    // Delisting detection — ONLY when Machiavelli served the REAL live sheet
    // (never delist during a temporary `fallback-cache` response!).
    if (!isFallback) {
      const feedStoreIds = new Set<string>();
      const feedUrls = new Set<string>();
      const feedNames = new Set<string>();
      for (const it of items) {
        const sid = normStoreId(it.id);
        if (sid) feedStoreIds.add(sid);
        const u = it.link || it.url;
        if (u) feedUrls.add(normUrl(u));
        if (it.name) feedNames.add(normName(it.name));
      }

      for (const p of db0.products) {
        if (!p.lastSeenInFeedAt || p.delistedAt) continue;
        const matchesId = Boolean(p.storeId && feedStoreIds.has(normStoreId(p.storeId)));
        const matchesUrl = Boolean(p.url && feedUrls.has(normUrl(p.url)));
        const matchesName = feedNames.has(normName(p.name));
        if (!matchesId && !matchesUrl && !matchesName) {
          const gone: Product = { ...p, delistedAt: now };
          touched.set(gone.id, gone);
          delistedCount++;
          const already = (db0.storeEvents ?? []).some(
            (e) => e.type === 'delisted' && e.productId === p.id && Date.now() - new Date(e.at).getTime() < 24 * 3600 * 1000,
          );
          if (!already) {
            newEvents.push({
              at: now,
              type: 'delisted',
              productId: p.id,
              storeId: p.storeId ?? null,
              productName: p.name,
              listedAt: p.listedAt ?? null,
              via,
              detail: 'store se hat gaya (no longer on the store feed)',
            });
          }
        }
      }
    }

    let finalQueue: NewProductQueueItem[] = [];
    let finalEvents: StoreEvent[] = [];
    const monitor: MonitorState = {
      lastRunAt: now,
      lastStatus: isFallback ? 'fallback' : 'ok',
      feedSource: meta.source === 'error' ? 'unknown' : meta.source,
      feedLastUpdated: meta.lastUpdated,
      apiUrl: meta.apiUrl,
      storeOrigin: meta.storeOrigin,
      feedCount: items.length,
      totalInactive: meta.totalInactive,
      trackedCount: db0.products.length + added,
      added,
      updated,
      delisted: delistedCount,
      lastWebhookAt: via === 'webhook' ? now : prev.lastWebhookAt ?? null,
      lastError: isFallback ? (meta.error ?? 'Machiavelli returned fallback-cache; delist check paused') : null,
    };

    await updateDB((db) => {
      for (const [id, p] of touched) {
        const i = db.products.findIndex((x) => x.id === id);
        if (i >= 0) db.products[i] = p;
        else db.products.push(p);
      }
      db.website.totalProducts = db.products.length;
      db.storeEvents = [...newEvents, ...(db.storeEvents ?? [])].slice(0, MAX_STORE_EVENTS);
      monitor.trackedCount = db.products.length;
      db.monitor = monitor;
      finalQueue = getUnpromotedNewProducts(db);
      finalEvents = (newEvents.length ? newEvents : db.storeEvents).slice(0, 20);
    });

    if (newEvents.length > 0) {
      await log(
        'monitor',
        `Machiavelli monitor (${via}): ${added} added, ${updated} updated, ${delistedCount} hat gaye — ${newEvents.map((e) => `${e.type}: ${e.productName}`).slice(0, 4).join(', ')}`,
        'success',
      );
    } else if (isFallback) {
      await log('monitor', 'Machiavelli feed served fallback-cache — skipped new/delist detection to protect real catalogue.', 'warn');
    }

    return { monitor, events: finalEvents, newEvents, newProductsQueue: finalQueue };
  } catch (err) {
    const monitor: MonitorState = {
      ...emptyMonitor(),
      lastRunAt: new Date().toISOString(),
      lastStatus: 'unreachable',
      lastError: err instanceof Error ? err.message : String(err),
    };
    return { monitor, events: [], newEvents: [], newProductsQueue: [] };
  }
}

/* ── Unique visitors ─────────────────────────────────────────────────────── */

/**
 * Record a dashboard visit for `vid` (first-party cookie uuid). Repeat visits
 * by the same vid never increase `unique` — only `totalVisits`.
 */
export async function recordVisit(vid: string, path: string): Promise<{ unique: number; totalVisits: number; lastAt: string }> {
  const at = new Date().toISOString();
  return updateDB((db) => {
    const v: VisitorStats = db.visitors ?? { visitorIds: [], totalVisits: 0, events: [], updatedAt: null };
    if (!v.visitorIds.includes(vid)) v.visitorIds.push(vid);
    v.totalVisits += 1;
    const ev: VisitEvent = { at, vid: vid.slice(0, 8), path };
    v.events = [ev, ...v.events].slice(0, MAX_VISIT_EVENTS);
    v.updatedAt = at;
    db.visitors = v;
    return { unique: v.visitorIds.length, totalVisits: v.totalVisits, lastAt: at };
  });
}

export function visitorSnapshot(v: VisitorStats | undefined): {
  unique: number;
  totalVisits: number;
  lastAt: string | null;
  recent: VisitEvent[];
} {
  const s = v ?? { visitorIds: [], totalVisits: 0, events: [], updatedAt: null };
  return {
    unique: s.visitorIds.length,
    totalVisits: s.totalVisits,
    lastAt: s.updatedAt,
    recent: s.events.slice(0, 5),
  };
}
