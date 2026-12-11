import * as cheerio from 'cheerio';
import type { Product, ScanMethod, ScanSummary, WebsiteConfig } from '../types';
import { hashId, readDB, updateDB, CACHE_DIR } from '../store';
import fs from 'fs/promises';
import path from 'path';
import { politeFetch, fetchBinary, normalizeUrl, sameSite, safeLog, domainOf } from './fetcher';
import { fetchRobots, isPathAllowed } from './robots';
import { findJsonLdProducts, productFromJsonLd } from './jsonld';
import { extractFromHtml, detectSiteName } from './html';
import { discoverUrlsFromSitemaps, discoverFromListingPages, tryOfficialApi } from './sitemap';

// ─────────────────────────────────────────────────────────────────────────────
// Website Product Scanner orchestrator.
// Priority: official API → sitemap.xml → Schema.org → listing pages → HTML.
// Reads ONLY the connected website. Never touches external marketplaces.
// ─────────────────────────────────────────────────────────────────────────────

function mergeProducts(existing: Product | undefined, incoming: Product): Product {
  if (!existing) {
    return { ...incoming, id: hashId(incoming.url) };
  }
  const merged: Product = {
    ...existing,
    name: incoming.name || existing.name,
    description: incoming.description ?? existing.description,
    price: incoming.price ?? existing.price,
    category: incoming.category ?? existing.category,
    images: [...new Set([...existing.images, ...incoming.images])].slice(0, 8),
    highlights: [...new Set([...existing.highlights, ...incoming.highlights])].slice(0, 6),
    availability: incoming.availability ?? existing.availability,
    brand: incoming.brand ?? existing.brand,
    scrapedAt: new Date().toISOString(),
    source: incoming.source,
    url: incoming.url || existing.url,
    missing: [],
  };
  const missing: string[] = [];
  if (!merged.description) missing.push('description');
  if (merged.images.length === 0) missing.push('images');
  if (!merged.price) missing.push('price');
  if (!merged.category) missing.push('category');
  if (!merged.availability) missing.push('availability');
  if (merged.highlights.length === 0) missing.push('highlights');
  merged.missing = missing;
  return merged;
}

async function cacheProductImage(imageUrl: string): Promise<void> {
  try {
    const file = path.join(CACHE_DIR, `${hashId(imageUrl)}.img`);
    await fs.access(file);
    return; // already cached
  } catch {
    /* not cached */
  }
  const res = await fetchBinary(imageUrl);
  if (!res) return;
  await fs.writeFile(path.join(CACHE_DIR, `${hashId(imageUrl)}.img`), res.buf);
}

export interface ScanResult extends ScanSummary {
  products: Product[];
}

export async function scanWebsite(config: WebsiteConfig): Promise<ScanResult> {
  const errors: string[] = [];
  const methods = new Set<ScanMethod>();
  const started = new Date().toISOString();

  if (!config.url) {
    return {
      at: started,
      status: 'failed',
      productsFound: 0,
      newProducts: 0,
      updatedProducts: 0,
      pagesScanned: 0,
      message: 'No website URL configured. Add one in Website Connection first.',
      methods: [],
      errors: ['No website URL'],
      products: [],
    };
  }

  const origin = new URL(config.url).origin;
  await safeLog('scanner', `Scan started for ${config.url}`);

  // 1. robots.txt — we never bypass restrictions
  const robots = await fetchRobots(config.url);
  await safeLog('scanner', `robots.txt: ${robots.reason}`);
  if (robots.fetched && !isPathAllowed(robots, config.url)) {
    const summary: ScanResult = {
      at: started,
      status: 'failed',
      productsFound: 0,
      newProducts: 0,
      updatedProducts: 0,
      pagesScanned: 0,
      message: `Blocked by robots.txt: ${robots.reason}`,
      methods: [],
      errors: ['robots.txt disallows scanning'],
      products: [],
    };
    await persistScan(summary);
    return summary;
  }

  const discovered = new Map<string, ScanMethod>();
  let apiDetails: { urls: string[]; endpoint: string } | null = null;

  // 2. Official public API
  try {
    apiDetails = await tryOfficialApi(origin);
    if (apiDetails) {
      methods.add('api');
      apiDetails.urls.forEach((u) => discovered.set(u, 'api'));
      await safeLog('scanner', `Official API found at ${apiDetails.endpoint}: ${apiDetails.urls.length} products`, 'success');
    }
  } catch (err) {
    errors.push(`API probe failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 3. Sitemap.xml
  if (discovered.size < config.maxPagesPerScan) {
    try {
      const urls = await discoverUrlsFromSitemaps(origin, robots.sitemaps, config.maxPagesPerScan);
      if (urls.length > 0) {
        methods.add('sitemap');
        urls.forEach((u) => {
          if (!discovered.has(u)) discovered.set(u, 'sitemap');
        });
        await safeLog('scanner', `Sitemap discovery: ${urls.length} URLs`);
      }
    } catch (err) {
      errors.push(`Sitemap failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 4. Listing pages (public product listing pages)
  if (discovered.size < 5) {
    try {
      const urls = await discoverFromListingPages(origin, config.maxPagesPerScan);
      if (urls.length > 0) {
        methods.add('listing');
        urls.forEach((u) => {
          if (!discovered.has(u)) discovered.set(u, 'listing');
        });
        await safeLog('scanner', `Listing-page discovery: ${urls.length} product URLs`);
      }
    } catch (err) {
      errors.push(`Listing discovery failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Always include the configured URL itself as a candidate
  if (!discovered.has(config.url)) discovered.set(config.url.split('#')[0], 'html');

  // 5. Fetch and extract product data from each page
  const pageUrls = [...discovered.entries()]
    .filter(([u]) => {
      try {
        return isPathAllowed(robots, u);
      } catch {
        return false;
      }
    })
    .slice(0, config.maxPagesPerScan);

  const found: Product[] = [];
  let pagesScanned = 0;

  for (const [pageUrl, method] of pageUrls) {
    if (!sameSite(config.url, pageUrl)) continue;
    try {
      const res = await politeFetch(pageUrl, { timeoutMs: 15000 });
      pagesScanned++;
      if (res.status >= 400) continue;
      const $ = cheerio.load(res.body);

      // Auto-detect website name from homepage
      if (config.autoDetectName && (pageUrl === config.url || pageUrl === origin + '/')) {
        const detected = detectSiteName(res.body, domainOf(config.url));
        if (detected) {
          await updateDB((db) => {
            if (db.website.autoDetectName) db.website.name = detected;
          });
          await safeLog('scanner', `Website name auto-detected: ${detected}`, 'success');
        }
      }

      const products = findJsonLdProducts($, pageUrl);
      if (products.length > 0) {
        methods.add('jsonld');
        products.forEach((p) => found.push({ ...p, source: p.source === 'html' ? method : 'jsonld' }));
      } else {
        // Skip listing/home pages (they link to many products — they are not products themselves)
        const { findProductLinks } = await import('./html');
        const links = findProductLinks(res.body, pageUrl);
        const isListing = links.length >= 3 || pageUrl.replace(/\/$/, '') === origin.replace(/\/$/, '');
        if (!isListing) {
          // Structured data absent → conservative HTML extraction
          const p = extractFromHtml(res.body, pageUrl);
          if (p && (p.images.length > 0 || p.price)) {
            methods.add('html');
            found.push({ ...p, source: method === 'api' ? 'api' : 'html' });
          }
        }
      }
    } catch (err) {
      errors.push(`Fetch failed ${pageUrl}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (found.length >= config.maxPagesPerScan) break;
  }

  // Merge + persist
  let newCount = 0;
  let updatedCount = 0;
  const finalProducts = await updateDB((db) => {
    const byUrl = new Map(db.products.map((p) => [p.url, p]));
    for (const incoming of found) {
      // duplicate detection: by URL first, then by normalized name
      const existingByUrl = byUrl.get(incoming.url);
      const existingByName = db.products.find(
        (p) => p.name.trim().toLowerCase() === incoming.name.trim().toLowerCase() && p.url !== incoming.url,
      );
      const existing = existingByUrl ?? existingByName;
      const merged = mergeProducts(existing, incoming);
      if (!existing) {
        newCount++;
        db.products.push(merged);
        byUrl.set(merged.url, merged);
      } else {
        updatedCount++;
        const idx = db.products.findIndex((p) => p.id === existing.id);
        if (idx >= 0) db.products[idx] = merged;
        byUrl.set(merged.url, merged);
      }
    }
    db.website.totalProducts = db.products.length;
    return db.products;
  });

  // Cache product images locally (best effort — needed later for posters)
  for (const p of finalProducts.slice(-50)) {
    for (const img of p.images.slice(0, 3)) {
      await cacheProductImage(img).catch(() => undefined);
    }
  }

  const status: ScanSummary['status'] =
    found.length > 0 ? (errors.length > 0 ? 'partial' : 'success') : errors.length > 0 ? 'failed' : 'partial';

  const summary: ScanResult = {
    at: started,
    status,
    productsFound: found.length,
    newProducts: newCount,
    updatedProducts: updatedCount,
    pagesScanned,
    message:
      found.length > 0
        ? `Discovered ${found.length} product page(s); ${newCount} new, ${updatedCount} updated.`
        : `No products found on ${config.url}. The site may render products with JavaScript only, or products live on pages we did not find. Try adding a product URL manually.`,
    methods: [...methods],
    errors: errors.slice(0, 12),
    products: finalProducts,
  };

  await persistScan(summary);
  await safeLog('scanner', summary.message, status === 'success' ? 'success' : status === 'failed' ? 'error' : 'warn');
  return summary;
}

async function persistScan(summary: ScanResult) {
  const { products: _drop, ...rest } = summary;
  await updateDB((db) => {
    db.website.lastScan = rest;
  });
}

/** Detect a website's display name (used by the Website Connection panel). */
export async function detectWebsiteName(url: string): Promise<string | null> {
  const normalized = normalizeUrl(url);
  const res = await politeFetch(normalized, { timeoutMs: 12000 }).catch(() => null);
  if (!res || res.status >= 400) return null;
  return detectSiteName(res.body, domainOf(normalized));
}

/** Manually add a single product by URL (manual override path). */
export async function addProductByUrl(url: string): Promise<{ ok: boolean; message: string; product?: Product }> {
  const normalized = normalizeUrl(url);
  const config = (await readDB()).website;
  if (config.url && !sameSite(config.url, normalized)) {
    return {
      ok: false,
      message: `Refusing to add ${normalized}: it is not on the connected website (${domainOf(config.url)}). The connected website is the only product catalogue source.`,
    };
  }
  try {
    const res = await politeFetch(normalized, { timeoutMs: 15000 });
    if (res.status >= 400) return { ok: false, message: `Page returned HTTP ${res.status}` };
    const $ = cheerio.load(res.body);
    let product: Product | null = findJsonLdProducts($, normalized)[0] ?? null;
    if (!product) product = extractFromHtml(res.body, normalized);
    if (!product) return { ok: false, message: 'Could not extract product data from that page.' };
    product.source = 'manual';
    const saved = await updateDB((db) => {
      const existing = db.products.find((p) => p.url === product!.url || p.name.toLowerCase() === product!.name.toLowerCase());
      const merged = mergeProducts(existing, product!);
      if (!existing) db.products.push(merged);
      else {
        const idx = db.products.findIndex((p) => p.id === existing.id);
        db.products[idx] = merged;
      }
      db.website.totalProducts = db.products.length;
      return merged;
    });
    for (const img of saved.images.slice(0, 3)) await cacheProductImage(img).catch(() => undefined);
    return { ok: true, message: `Added "${saved.name}" to the catalogue.`, product: saved };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
