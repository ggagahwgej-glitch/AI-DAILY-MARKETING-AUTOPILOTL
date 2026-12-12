import fs from 'fs/promises';
import path from 'path';
import { NextRequest } from 'next/server';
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

  // ?ensure=1 — synchronously generate whatever is missing, return the final
  // state (live end-to-end test trigger; same work as POST {action:'ensure'}).
  if (sp.get('ensure') === '1') {
    const fresh = await ensureDailyPack({ force: sp.get('force') === '1' });
    return ok({ pack: fresh, packSize: PACK_SIZE, ready: fresh.status === 'ready' });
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
    const pack = await ensureDailyPack({ force });
    return ok({ message: `Daily pack ${pack.date} is ${pack.status}.`, pack });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), 500);
  }
}
