#!/usr/bin/env node
/**
 * Safe, public-catalog-only Supabase Storage migration. No raw db.json,
 * secrets.json, visitor records, or media are ever exported to GitHub.
 * Usage: node scripts/portable-catalog.mjs export|import [--apply]
 * Export reads SOURCE_DB_FILE (for an offline source) or source Supabase env.
 * Import requires DEST_* env and --apply; otherwise it only validates input.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'migration-output', 'portable-catalog.json');
const BUCKET = 'autopilot';

const str = (x, max = 1000) => typeof x === 'string' ? x.slice(0, max) : '';
const strings = (x, max = 8) => Array.isArray(x) ? x.slice(0, max).map((v) => str(v)).filter(Boolean) : [];
function publicUrl(x) {
  if (!x) return '';
  try {
    const u = new URL(x);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    // Query strings/fragments often hold access tokens, session IDs or PII.
    return `${u.origin}${u.pathname}`;
  } catch { return ''; }
}

export function safeCatalog(db) {
  if (!db || !Array.isArray(db.products) || !db.website) throw new Error('Invalid source database');
  const w = db.website;
  return {
    format: 'autopilot-public-catalog-v1',
    // Explicit allowlist: do NOT spread database, settings, providers, packs,
    // promotions, analytics, visitors, logs, secrets or short links.
    website: {
      url: publicUrl(w.url),
      ctaUrl: publicUrl(w.ctaUrl),
      name: str(w.name, 120),
    },
    products: db.products.slice(0, 2000).map((p) => ({
      id: str(p.id, 150), name: str(p.name, 250), url: publicUrl(p.url),
      description: p.description ? str(p.description, 2500) : null,
      price: p.price ? { value: str(p.price.value, 80), currency: str(p.price.currency, 20) || null } : null,
      category: str(p.category, 100) || null,
      images: strings(p.images, 12).map(publicUrl).filter(Boolean),
      highlights: strings(p.highlights, 12),
      availability: str(p.availability, 80) || null,
      brand: str(p.brand, 120) || null,
      scrapedAt: str(p.scrapedAt, 40),
      source: ['api', 'sitemap', 'jsonld', 'listing', 'html', 'manual', 'monitor'].includes(p.source) ? p.source : 'manual',
      missing: strings(p.missing, 20), rating: str(p.rating, 20) || null,
    })).filter((p) => p.id && p.name && p.url),
  };
}

function endpoint(url, secret) {
  if (!url || !secret) throw new Error('Missing Supabase URL or service role key in environment');
  const u = new URL(url);
  // Restrict to an actual Supabase host; never send the service role key to
  // arbitrary URLs. No query strings, subpaths, or http endpoints allowed.
  if (u.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(u.hostname) || u.pathname !== '/' || u.search || u.hash || u.username || u.password) {
    throw new Error('Expected https://<project-ref>.supabase.co/');
  }
  return { url: u.origin, secret };
}

async function objectGet(ep) {
  const res = await fetch(`${ep.url}/storage/v1/object/${BUCKET}/data/db.json`, {
    headers: { Authorization: `Bearer ${ep.secret}` }, signal: AbortSignal.timeout(30000), cache: 'no-store',
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`Reading destination/source database failed (HTTP ${res.status})`);
  return res.json();
}

function validateCatalog(obj) {
  if (obj?.format !== 'autopilot-public-catalog-v1') throw new Error('Unsupported catalog format');
  // Re-allowlist on import too: a modified JSON file must never inject
  // credentials or private app state into data/db.json.
  const clean = safeCatalog(obj);
  if (!clean.website.url || !clean.products.length) throw new Error('Catalog has no valid website/products');
  return clean;
}

async function main() {
  const [mode, flag] = process.argv.slice(2);
  if (!['export', 'import'].includes(mode) || (flag && flag !== '--apply')) {
    throw new Error('Usage: node scripts/portable-catalog.mjs export | import [--apply]');
  }
  if (mode === 'export') {
    const source = process.env.SOURCE_DB_FILE
      ? JSON.parse(await readFile(process.env.SOURCE_DB_FILE, 'utf8'))
      : await objectGet(endpoint(process.env.SOURCE_SUPABASE_URL, process.env.SOURCE_SERVICE_ROLE_KEY));
    if (!source) throw new Error('Source data/db.json not found; check the project URL/bucket');
    const catalog = validateCatalog(safeCatalog(source));
    await mkdir(path.dirname(OUT), { recursive: true, mode: 0o700 });
    await writeFile(OUT, JSON.stringify(catalog, null, 2) + '\n', { mode: 0o600 });
    console.log(`Exported ${catalog.products.length} public products to ${OUT}. Review EACH field before sharing; file is gitignored by default.`);
    return;
  }
  const catalog = validateCatalog(JSON.parse(await readFile(OUT, 'utf8')));
  console.log(`Validated ${catalog.products.length} products. No secrets, pack history, visitor events, or generated media will be imported.`);
  if (flag !== '--apply') { console.log('Dry run only. Pass --apply to write to an EMPTY destination.'); return; }
  const ep = endpoint(process.env.DEST_SUPABASE_URL, process.env.DEST_SERVICE_ROLE_KEY);
  const existing = await objectGet(ep);
  if (existing) throw new Error('Destination data/db.json already exists. Refusing to overwrite; use a fresh bucket/project.');
  const db = {
    website: {
      ...catalog.website, autoDetectName: false, scanFrequency: 'daily', categoryFilters: [],
      selectionPreferences: { preferCategories: [], avoidCategories: [], minImages: 1, preferComplete: true },
      maxPagesPerScan: 150, lastScan: null, totalProducts: catalog.products.length, robotsRespected: true,
    },
    products: catalog.products,
  };
  // Runtime mergeDB fills missing settings with fresh defaults, including a
  // NEW automation secret. Never copy the source database or old credentials.
  const res = await fetch(`${ep.url}/storage/v1/object/${BUCKET}/data/db.json`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ep.secret}`, 'Content-Type': 'application/json', 'x-upsert': 'false' },
    body: JSON.stringify(db), signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Destination write failed (HTTP ${res.status}); ensure '${BUCKET}' bucket exists.`);
  console.log('Imported catalog into the destination. Add fresh env vars/keys privately; historical media and secrets were not migrated.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
