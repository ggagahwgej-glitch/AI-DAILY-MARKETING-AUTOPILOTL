import fs from 'fs/promises';
import path from 'path';
import { NextRequest, after } from 'next/server';
import { readDB, DATA_DIR } from '@/lib/store';
import { ensureDailyPack, getDailyPack, packFileEntries, PACK_SIZE } from '@/lib/dailyPack';
import { buildZip, type ZipEntry } from '@/lib/zip';
import { ok, fail } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GET /api/pack — today's automatic content pack state (no generation).
 * GET /api/pack?format=zip — download everything as one ZIP.
 * POST /api/pack { action: 'ensure' | 'regenerate' } — generate whatever is
 * missing (or everything again). The pack generates itself on the daily cron
 * AND on page load when serverless storage lost the files.
 */
export async function GET(req: NextRequest) {
  const db = await readDB();
  const pack = await getDailyPack();
  const sp = new URL(req.url).searchParams;

  // ?ensure=1 — kick generation into the BACKGROUND and return immediately.
  // `after()` keeps the function alive AFTER the response is sent, so the
  // pipeline completes even if the tab closes or the client disconnects —
  // this is what makes the pack ready when the user comes back. (?force=1
  // regenerates everything; it also implies ensure so a bare ?force=1 can
  // never be a silent no-op.)
  if (sp.get('ensure') === '1' || sp.get('force') === '1') {
    const force = sp.get('force') === '1';
    after(() => ensureDailyPack({ force }));
    return ok({ started: true, force, pack: pack ?? null, packSize: PACK_SIZE, ready: pack?.status === 'ready' });
  }

  if (sp.get('format') === 'zip') {
    // Serve-first: build the ZIP from whatever exists NOW (downloads must not
    // block on generation). Only a completely missing pack triggers the heal.
    let cur = pack;
    if (!cur) {
      await ensureDailyPack({});
      cur = (await getDailyPack()) ?? null;
    }
    if (!cur) return fail('No pack yet — open the Daily Pack page once to generate it.', 404);
    const entries: ZipEntry[] = [];
    for (const f of packFileEntries(cur)) {
      const abs = path.join(DATA_DIR, f.rel);
      try {
        entries.push({ name: f.name, data: await fs.readFile(abs) });
      } catch {
        /* skip missing */
      }
    }
    // Captions as a plain-text sheet inside the ZIP too.
    const sheet = cur.items
      .map((it, i) => {
        const caps = it.captionVariants
          .map((v, vi) => `\n  Caption ${vi + 1} (${v.style}):\n    ${v.caption}\n    CTA: ${v.cta}\n    ${v.hashtags.join(' ')}`)
          .join('\n');
        return `${i + 1}. ${it.productName}\n   Buy: ${it.productUrl}${caps}`;
      })
      .join('\n\n');
    entries.push({
      name: `captions/captions-${cur.date}.txt`,
      data: Buffer.from(`Daily Content Pack — ${cur.date}\n${'='.repeat(50)}\n\n${sheet}\n`),
    });
    const zip = buildZip(entries);
    return new Response(new Uint8Array(zip), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="daily-pack-${cur.date}.zip"`,
      },
    });
  }

  return ok({
    pack: pack ?? null,
    packSize: PACK_SIZE,
    ready: pack?.status === 'ready',
  });
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { action?: string };
    const force = body.action === 'regenerate';
    // Background generation via after() — survives tab close / client
    // disconnect (the function keeps running until the pipeline finishes).
    after(() => ensureDailyPack({ force }));
    const current = await getDailyPack();
    return ok({ started: true, force, message: 'Generation started in the background.', pack: current ?? null });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), 500);
  }
}
