import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Everything is OPEN again (owner request: "jo jo gayab kiya tha unko on kar
 * do"). This test guards the restore so a stealth lockdown can never silently
 * come back and break video/voice/upload access:
 *   1. no middleware may block pages/APIs,
 *   2. every UI page must exist on disk,
 *   3. every API route used by the UI must exist,
 *   4. the sidebar must link to every page (nothing hidden from the menu).
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'src', 'app');

// 1) No route-blocking middleware.
assert.equal(
  existsSync(join(root, 'src', 'middleware.ts')),
  false,
  'src/middleware.ts exists again — it returns 404 for admin pages/APIs and blocks video voice upload access',
);

// 2) UI pages that must all be reachable.
const PAGES = [
  'pack',
  'daily',
  'scanner',
  'video',
  'voice',
  'publishing',
  'website',
  'analytics',
  'providers',
  'settings',
];
for (const page of PAGES) {
  assert.ok(existsSync(join(appDir, page, 'page.tsx')), `missing page: /${page}`);
}

// 3) API routes the UI depends on (video build, voice synthesis, publish, keys).
const APIS = [
  'pack',
  'pack/file',
  'video',
  'tts',
  'voice',
  'settings',
  'state',
  'scan',
  'selection',
  'promotions',
  'providers',
  'publish/youtube',
  'publish/instagram',
  'website',
  'website/detect',
  'analytics',
  'checklist',
  'monitor',
  'cron/daily',
  'webhooks/machiavelli',
];
for (const api of APIS) {
  assert.ok(existsSync(join(appDir, 'api', api, 'route.ts')), `missing API route: /api/${api}`);
}

// 4) Sidebar must expose every page (no hidden menu items).
const sidebar = readFileSync(join(root, 'src', 'components', 'Sidebar.tsx'), 'utf8');
for (const page of PAGES) {
  assert.ok(sidebar.includes(`'/${page}'`), `sidebar is missing a link to /${page}`);
}

// 5) Root layout must mount the sidebar shell (not a bare page wrapper).
const layout = readFileSync(join(appDir, 'layout.tsx'), 'utf8');
assert.match(layout, /AppShell/, 'layout.tsx must render AppShell (sidebar + ☰ menu)');
assert.doesNotMatch(layout, /index: false/, 'layout.tsx must allow search indexing again');

console.log(
  `PASS: ${PAGES.length} pages, ${APIS.length} API routes open and linked in the sidebar; no route-blocking middleware.`,
);
