import * as cheerio from 'cheerio';
import { politeFetch, sameSite } from './fetcher';

// ─────────────────────────────────────────────────────────────────────────────
// Sitemap.xml discovery: sitemap index → urlsets, filtered to product-ish URLs.
// ─────────────────────────────────────────────────────────────────────────────

const PRODUCT_URL_HINT =
  /\/(product|products|p|dp|item|shop|collection|catalog|store)\/|\/[^/]+\.(html?)$|[?&](pid|product_id)=/i;

async function parseSitemap(url: string, depth = 0): Promise<string[]> {
  if (depth > 2) return [];
  let body: string;
  try {
    const res = await politeFetch(url, { accept: 'application/xml,text/xml,*/*;q=0.5', timeoutMs: 12000 });
    if (res.status >= 400) return [];
    body = res.body;
  } catch {
    return [];
  }

  const $ = cheerio.load(body, { xmlMode: true });
  const urls: string[] = [];

  // Sitemap index?
  const nested = $('sitemap > loc')
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean);
  if (nested.length > 0) {
    for (const child of nested.slice(0, 5)) {
      urls.push(...(await parseSitemap(child, depth + 1)));
    }
    return urls;
  }

  $('url > loc')
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean)
    .forEach((u) => urls.push(u));
  return urls;
}

export async function discoverUrlsFromSitemaps(
  origin: string,
  sitemapUrls: string[],
  maxUrls: number,
): Promise<string[]> {
  const candidates = sitemapUrls.length > 0 ? sitemapUrls : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/sitemap-index.xml`];
  const all = new Set<string>();
  for (const sm of candidates) {
    for (const u of await parseSitemap(sm)) {
      if (sameSite(origin, u)) all.add(u.split('#')[0]);
      if (all.size >= maxUrls * 3) break;
    }
    if (all.size >= maxUrls * 3) break;
  }
  const list = [...all];
  const productish = list.filter((u) => PRODUCT_URL_HINT.test(new URL(u).pathname + new URL(u).search));
  // Prefer product-looking URLs but keep others as a fallback pool
  return [...productish, ...list.filter((u) => !productish.includes(u))].slice(0, maxUrls);
}

export async function discoverFromListingPages(origin: string, maxUrls: number): Promise<string[]> {
  const roots = [
    `${origin}/products`,
    `${origin}/shop`,
    `${origin}/collection/all`,
    `${origin}/collections/all`,
    `${origin}/catalog`,
    `${origin}/store`,
    `${origin}/`,
  ];
  const out = new Set<string>();
  for (const root of roots) {
    try {
      const res = await politeFetch(root, { timeoutMs: 12000 });
      if (res.status >= 400) continue;
      const { findProductLinks } = await import('./html');
      for (const link of findProductLinks(res.body, root)) {
        if (sameSite(origin, link.url)) out.add(link.url);
        if (out.size >= maxUrls) return [...out];
      }
    } catch {
      /* try next */
    }
  }
  return [...out];
}

export async function tryOfficialApi(origin: string): Promise<{ urls: string[]; endpoint: string } | null> {
  // Common public product API conventions (read-only, no auth bypass — 401/403 just means "not public")
  const endpoints = [`${origin}/api/products`, `${origin}/products.json`, `${origin}/api/v1/products`, `${origin}/api/items`];
  for (const ep of endpoints) {
    try {
      const res = await politeFetch(ep, { accept: 'application/json', timeoutMs: 10000, maxBytes: 2 * 1024 * 1024 });
      if (res.status !== 200 || !res.contentType.includes('json')) continue;
      const data = JSON.parse(res.body) as unknown;
      const arr = Array.isArray(data)
        ? data
        : ((data as Record<string, unknown>)?.products ??
          (data as Record<string, unknown>)?.items ??
          (data as Record<string, unknown>)?.data ??
          null);
      if (Array.isArray(arr) && arr.length > 0) {
        const urls: string[] = [];
        for (const item of arr.slice(0, 200)) {
          const rec = item as Record<string, unknown>;
          const handle = typeof rec.handle === 'string' ? rec.handle : null;
          const u =
            (typeof rec.url === 'string' && rec.url) ||
            (typeof rec.link === 'string' && rec.link) ||
            (typeof rec.slug === 'string' && `${origin}/products/${rec.slug}`) ||
            (handle && `${origin}/products/${handle}`) ||
            (typeof rec.id !== 'undefined' && `${origin}/products/${rec.id}`);
          if (u) urls.push(new URL(String(u), origin).toString());
        }
        if (urls.length > 0) return { urls, endpoint: ep };
      }
    } catch {
      /* try next endpoint */
    }
  }
  return null;
}
