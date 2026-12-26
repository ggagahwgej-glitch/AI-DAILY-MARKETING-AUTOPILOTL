/**
 * Agentic Machiavelli store monitor + unique-visitor tracking.
 *
 * Monitor: watches the live store feed (/api/products) and detects what the
 * owner changed — new products, price moves, rating changes, delisted items.
 * Every change becomes a StoreEvent the dashboard shows and the product pool
 * updates automatically, so posters/videos always build from FRESH product
 * data. Runs on dashboard traffic and before each pack build (never on cron).
 *
 * Visitors: first-party cookie uuid → UNIQUE people, not page views. The same
 * visitor coming back 10 times counts as ONE unique (their repeat shows only
 * in `totalVisits`). Events record "kab aaye".
 */

import { readDB, updateDB, log } from './store';
import { fetchStoreCatalog, type StoreProduct } from './providers/storeSync';
import type { MonitorState, Product, StoreEvent, VisitEvent, VisitorStats } from './types';

const MONITOR_TTL_MS = 60 * 1000; // Task-42: LIVE-TIME store awareness — re-check the feed every 60s (owner: "jo bhi product add hota ya ghatta toh live time me pata cal jata")
const MAX_STORE_EVENTS = 60;
const MAX_VISIT_EVENTS = 400;

const normUrl = (u: string): string =>
  u.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
const normName = (n: string): string => n.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const slugify = (n: string): string =>
  n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

function mapFeedProduct(item: StoreProduct, existingId?: string): Product {
  const name = item.name ?? 'Untitled product';
  const priceVal =
    item.price && String(item.price).trim()
      ? String(item.price).trim()
      : typeof item.numericPrice === 'number'
        ? `₹${item.numericPrice}`
        : '';
  return {
    id: existingId ?? `mch-${slugify(name) || Date.now().toString(36)}`,
    name,
    url: item.link || item.url || '',
    description: item.details ?? '',
    price: priceVal ? { value: priceVal, currency: null } : null,
    category: item.category ?? null,
    images: feedImages(item),
    highlights: [],
    availability: null,
    brand: item.store ?? null,
    rating: item.rating !== undefined && item.rating !== null && String(item.rating).trim() !== ''
      ? String(item.rating).trim()
      : null,
    scrapedAt: new Date().toISOString(),
    source: 'monitor',
    missing: [],
    // Task-42: this product IS on the live store feed right now — the monitor
    // must know it as a feed product so its REMOVAL can be detected later.
    lastSeenInFeedAt: new Date().toISOString(),
    delistedAt: null,
  } as unknown as Product;
}

const STORE_ORIGIN = 'https://machiavelli-in.vercel.app';

/** Feed images may be absolute or store-relative ("/products/…") — normalize both. */
function feedImages(item: StoreProduct): string[] {
  return (item.images ?? [])
    .filter((u): u is string => typeof u === 'string' && u.trim() !== '')
    .map((u) => (u.startsWith('http') ? u : `${STORE_ORIGIN}${u.startsWith('/') ? '' : '/'}${u}`))
    .slice(0, 6);
}

function diffDetail(p: Product, item: StoreProduct): string | null {
  const bits: string[] = [];
  const feedPrice =
    item.price && String(item.price).trim()
      ? String(item.price).trim()
      : typeof item.numericPrice === 'number'
        ? `₹${item.numericPrice}`
        : null;
  if (feedPrice && p.price?.value && feedPrice !== p.price.value) {
    bits.push(`${p.price.value} → ${feedPrice}`);
  }
  const feedRating =
    item.rating !== undefined && item.rating !== null && String(item.rating).trim() !== ''
      ? String(item.rating).trim()
      : null;
  if (feedRating && (p.rating ?? null) !== feedRating) {
    bits.push(`★ ${p.rating ?? '—'} → ★ ${feedRating}`);
  }
  if (item.name && p.name && normName(item.name) !== normName(p.name)) {
    bits.push('name updated');
  }
  return bits.length > 0 ? bits.join(' · ') : null;
}

function emptyMonitor(): MonitorState {
  return { lastRunAt: null, lastStatus: 'never', feedCount: 0, trackedCount: 0, added: 0, updated: 0 };
}

/**
 * One monitoring pass over the live store feed. Never throws; returns the
 * current monitor state + the newest events for the dashboard.
 */
export async function runStoreMonitor(force = false): Promise<{
  monitor: MonitorState;
  events: StoreEvent[];
}> {
  try {
    const db0 = await readDB();
    const prev = db0.monitor ?? emptyMonitor();
    if (
      !force &&
      prev.lastRunAt &&
      Date.now() - new Date(prev.lastRunAt).getTime() < MONITOR_TTL_MS
    ) {
      return { monitor: prev, events: (db0.storeEvents ?? []).slice(0, 12) };
    }

    const items = await fetchStoreCatalog();
    if (items.length === 0) {
      const monitor: MonitorState = { ...prev, lastRunAt: new Date().toISOString(), lastStatus: 'unreachable' };
      await updateDB((db) => {
        db.monitor = monitor;
      });
      return { monitor, events: (db0.storeEvents ?? []).slice(0, 12) };
    }

    // Index the existing pool.
    const byUrl = new Map<string, Product>();
    const byName = new Map<string, Product>();
    for (const p of db0.products) {
      if (p.url) byUrl.set(normUrl(p.url), p);
      byName.set(normName(p.name), p);
    }

    const now = new Date().toISOString();
    const newEvents: StoreEvent[] = [];
    const touched = new Map<string, Product>();
    let added = 0;
    let updated = 0;

    for (const item of items) {
      const hit =
        (item.link || item.url ? byUrl.get(normUrl(item.link || item.url!)) : undefined) ??
        (item.name ? byName.get(normName(item.name)) : undefined);
      if (!hit) {
        if (!item.name) continue;
        const fresh = mapFeedProduct(item);
        // keep ids unique
        let id = fresh.id;
        let n = 2;
        while (db0.products.some((p) => p.id === id) || touched.has(id)) {
          id = `${fresh.id}-${n++}`;
        }
        fresh.id = id;
        touched.set(id, fresh);
        added++;
        // Same event never recorded twice (concurrent monitor passes race).
        const dupAdd = (db0.storeEvents ?? []).some(
          (e) => e.type === 'added' && e.productId === id && Date.now() - new Date(e.at).getTime() < 3600 * 1000,
        );
        if (!dupAdd) {
          newEvents.push({
            at: now,
            type: 'added',
            productId: id,
            productName: fresh.name,
            detail: `new product live on the store${fresh.price?.value ? ` · ${fresh.price.value}` : ''}${fresh.rating ? ` · ★ ${fresh.rating}` : ''}`,
          });
        }
        continue;
      }
      const detail = diffDetail(hit, item);
      const feedImgs = feedImages(item);
      const needsMedia = (hit.images?.length ?? 0) === 0 && feedImgs.length > 0;
      const needsDesc = !hit.description && Boolean(item.details);
      // Task-42: RELISTED — the product had vanished from the store feed and is
      // BACK on the store. Clear the delisted mark and tell the owner live.
      const wasDelisted = Boolean(hit.delistedAt);
      const seenNow: Product = { ...hit, lastSeenInFeedAt: now, delistedAt: null };
      if (wasDelisted) {
        touched.set(seenNow.id, seenNow);
        const dupRe = (db0.storeEvents ?? []).some(
          (e) => e.type === 'relisted' && e.productId === seenNow.id && Date.now() - new Date(e.at).getTime() < 3600 * 1000,
        );
        if (!dupRe) {
          newEvents.push({ at: now, type: 'relisted', productId: seenNow.id, productName: seenNow.name, detail: 'wapas store par aa gaya' });
        }
        updated++;
      } else {
        touched.set(seenNow.id, seenNow);
      }
      if (detail || needsMedia || needsDesc) {
        const feedPrice =
          item.price && String(item.price).trim()
            ? String(item.price).trim()
            : typeof item.numericPrice === 'number'
              ? `₹${item.numericPrice}`
              : hit.price?.value ?? null;
        const feedRating =
          item.rating !== undefined && item.rating !== null && String(item.rating).trim() !== ''
            ? String(item.rating).trim()
            : hit.rating ?? null;
        const next: Product = {
          ...seenNow,
          price: feedPrice ? { value: feedPrice, currency: null } : hit.price,
          rating: feedRating,
          // Backfill media/description silently — a product without images can
          // never be selected (eligibility gate), so this matters more than the
          // cosmetic diff detail.
          images: (hit.images?.length ?? 0) > 0 ? hit.images : feedImgs,
          description: hit.description || item.details || '',
          scrapedAt: now,
        };
        touched.set(next.id, next);
        if (detail) {
          updated++;
          const dupUpd = (db0.storeEvents ?? []).some(
            (e) => e.type === 'updated' && e.productId === next.id && Date.now() - new Date(e.at).getTime() < 3600 * 1000,
          );
          if (!dupUpd) newEvents.push({ at: now, type: 'updated', productId: next.id, productName: next.name, detail });
        }
      }
    }

    // Feed items that vanished → delisted notice (product kept in the pool).
    const feedKeys = new Set<string>();
    for (const it of items) {
      const u = it.link || it.url;
      feedKeys.add(u ? normUrl(u) : normName(it.name ?? ''));
    }
    // Task-42 (owner: "jo bhi product add hota ya ghatta toh usai bhi Live
    // time me pata cal jata. Esai sahi karo") — THE GHATNA (removal) DETECTOR.
    // The old condition (p.source !== 'monitor') excluded EVERY product the
    // monitor itself had added — i.e. every real store product — so removals
    // were NEVER detected. NOW: a product that HAS been seen on the feed
    // (lastSeenInFeedAt set) and is no longer in it → 'delisted' event + the
    // product is marked delistedAt (it stays in the pool for history, but the
    // mark clears when it ever returns — see the relisted branch above).
    let delistedCount = 0;
    for (const p of db0.products) {
      if (!p.lastSeenInFeedAt || p.delistedAt) continue; // never a store product, or already reported
      const k = p.url ? normUrl(p.url) : normName(p.name);
      if (!feedKeys.has(k)) {
        const gone: Product = { ...p, delistedAt: now };
        touched.set(gone.id, gone);
        delistedCount++;
        const already = (db0.storeEvents ?? []).some(
          (e) => e.type === 'delisted' && e.productId === p.id && Date.now() - new Date(e.at).getTime() < 24 * 3600 * 1000,
        );
        if (!already) {
          newEvents.push({ at: now, type: 'delisted', productId: p.id, productName: p.name, detail: 'store se hat gaya (no longer on the store feed)' });
        }
      }
    }

    const monitor: MonitorState = {
      lastRunAt: now,
      lastStatus: 'ok',
      feedCount: items.length,
      trackedCount: db0.products.length + added,
      added,
      updated,
      delisted: delistedCount,
    };

    await updateDB((db) => {
      for (const [id, p] of touched) {
        const i = db.products.findIndex((x) => x.id === id);
        if (i >= 0) db.products[i] = p;
        else db.products.push(p);
      }
      db.storeEvents = [...newEvents, ...(db.storeEvents ?? [])].slice(0, MAX_STORE_EVENTS);
      db.monitor = monitor;
    });

    if (newEvents.length > 0) {
      await log('monitor', `Machiavelli monitor: ${added} added, ${updated} updated, ${delistedCount} hat gaye — ${newEvents.map((e) => `${e.type}: ${e.productName}`).slice(0, 4).join(', ')}`, 'success');
    }
    return { monitor, events: (newEvents.length ? newEvents : (db0.storeEvents ?? [])).slice(0, 12) };
  } catch (err) {
    const monitor: MonitorState = {
      ...emptyMonitor(),
      lastRunAt: new Date().toISOString(),
      lastStatus: 'unreachable',
    };
    return { monitor, events: [] };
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
