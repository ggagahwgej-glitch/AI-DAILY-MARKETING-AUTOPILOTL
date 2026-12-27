import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { middleware } from '../src/middleware';

function statusFor(pathname: string): number {
  const req = new NextRequest(`https://example.vercel.app${pathname}`);
  const res = middleware(req);
  return res.status;
}

function headerFor(pathname: string, header: string): string | null {
  const req = new NextRequest(`https://example.vercel.app${pathname}`);
  const res = middleware(req);
  return res.headers.get(header);
}

// Allowed routes (Daily Pack UI + required background automation + static assets)
const allowed = [
  '/',
  '/pack',
  '/pack/',
  '/api/pack',
  '/api/pack/file',
  '/api/monitor',
  '/api/cron/daily',
  '/api/webhooks/machiavelli',
  '/_next/static/chunk.js',
  '/music/ambient-morning-drift.mp3',
  '/r/abc123',
  '/ai/ort.wasm',
  '/favicon.ico',
  '/robots.txt',
];

for (const path of allowed) {
  const status = statusFor(path);
  assert.notEqual(status, 404, `Expected allowed route ${path} to pass middleware, got ${status}`);
  assert.equal(headerFor(path, 'X-Robots-Tag'), 'noindex, nofollow, noarchive');
}

// Hidden / admin / studio / debug routes MUST return 404 (including case & slash bypasses)
const blocked = [
  '/website',
  '/Website',
  '/website/',
  '/scanner',
  '/daily',
  '/video',
  '/voice',
  '/providers',
  '/publishing',
  '/analytics',
  '/settings',
  '/SETTINGS',
  '/settings/',
  '/api/website',
  '/api/website/detect',
  '/api/scan',
  '/api/selection',
  '/api/products',
  '/api/promotions',
  '/api/providers',
  '/api/PROVIDERS/',
  '/api/settings',
  '/api/state',
  '/api/state/restore',
  '/api/tts',
  '/api/video',
  '/api/upload',
  '/api/usage',
  '/api/visit',
  '/api/analytics',
  '/api/brain',
  '/api/checklist',
  '/api/memory',
  '/api/qc',
  '/api/files/db.json',
  '/api/files/secrets.json',
  '/api/publish/instagram',
  '/api/publish/youtube',
  '/api/publish/youtube/callback',
  '/api/pack/storage-debug',
  '/api/pack/test-video',
];

for (const path of blocked) {
  const status = statusFor(path);
  assert.equal(status, 404, `Expected hidden route ${path} to return 404, got ${status}`);
  assert.equal(headerFor(path, 'X-Robots-Tag'), 'noindex, nofollow, noarchive');
}

// Optional OWNER_PANEL_KEY behavior:
const prevOwnerKey = process.env.OWNER_PANEL_KEY;
try {
  // 1) Unset -> fails closed even with a header/cookie supplied
  delete process.env.OWNER_PANEL_KEY;
  assert.equal(
    middleware(new NextRequest('https://example.vercel.app/settings', { headers: { 'x-owner-key': 'any-value-at-all-123456' } })).status,
    404,
  );

  // 2) Short key (<16 chars) -> fails closed
  process.env.OWNER_PANEL_KEY = 'short';
  assert.equal(
    middleware(new NextRequest('https://example.vercel.app/settings', { headers: { 'x-owner-key': 'short' } })).status,
    404,
  );

  // 3) Valid key (16+ chars) -> wrong key gets 404; right header/cookie passes
  const validKey = 'owner-secret-key-2026-xyz';
  process.env.OWNER_PANEL_KEY = validKey;
  assert.equal(
    middleware(new NextRequest('https://example.vercel.app/settings', { headers: { 'x-owner-key': 'wrong-secret-key-2026-xyz' } })).status,
    404,
  );
  assert.notEqual(
    middleware(new NextRequest('https://example.vercel.app/settings', { headers: { 'x-owner-key': validKey } })).status,
    404,
  );
  assert.notEqual(
    middleware(new NextRequest('https://example.vercel.app/api/providers', { headers: { cookie: `owner_key=${validKey}` } })).status,
    404,
  );
} finally {
  if (prevOwnerKey === undefined) delete process.env.OWNER_PANEL_KEY;
  else process.env.OWNER_PANEL_KEY = prevOwnerKey;
}

console.log(`PASS: stealth middleware allowed ${allowed.length} routes, returned 404 for ${blocked.length} hidden/admin/debug routes, and verified OWNER_PANEL_KEY fail-closed behavior.`);
