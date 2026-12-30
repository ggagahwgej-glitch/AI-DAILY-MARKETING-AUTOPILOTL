import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { DATA_DIR, readDB, updateDB, log } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 240;

/**
 * /api/voice — the Voice Studio backend (restored).
 *
 * The Voice Studio page (src/app/voice/page.tsx) has always called
 * `/api/voice`, but the route did not exist — every "Generate voiceover",
 * "Save voice settings" and "Test MIA" click silently failed with a 404, which
 * is exactly why the owner saw "voice nahi chal raha".
 *
 * GET  /api/voice                          → engine identity + status
 * GET  /api/voice?generate=1&lang=hi&text= → build a real voice take and
 *      return { ok, playUrl, bytes, engine, voice, note } for the player
 * POST /api/voice { action: 'settings', ... } → save language + style
 * POST /api/voice { action: 'generate', ... } → render + attach the voiceover
 *      to today's promotion record
 */

type Lang = 'en' | 'hi';
const LANGS: Lang[] = ['en', 'hi'];
const STYLES = ['professional', 'friendly', 'energetic', 'calm', 'advertising'];

function normalizeLang(value: unknown): Lang {
  return LANGS.includes(value as Lang) ? (value as Lang) : 'en';
}

function normalizeStyle(value: unknown): string {
  return STYLES.includes(String(value)) ? String(value) : 'professional';
}

/** Synthesize a take, save it under data/audio and mirror it to shared storage. */
async function renderTake(text: string, language: Lang) {
  const { synthesizeVoicePack } = await import('@/lib/voice/pack');
  const { persistDataFile } = await import('@/lib/store');
  const out = await synthesizeVoicePack(text, { language });
  const name = `voice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${out.ext}`;
  const rel = path.posix.join('audio', name);
  const abs = path.join(DATA_DIR, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, out.audio);
  await persistDataFile(rel); // Supabase mirror — survives lambda / instance switches
  return { ...out, rel, name, bytes: out.audio.length };
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    if (sp.get('probe') || (!sp.get('generate') && !sp.get('text'))) {
      const { voicePackStatus } = await import('@/lib/voice/pack');
      const { MIA_LOCAL } = await import('@/lib/voice/local');
      return NextResponse.json({
        ok: true,
        ...voicePackStatus(),
        activeVoice: MIA_LOCAL.voice,
        languages: LANGS,
        styles: STYLES,
      });
    }

    const text = (sp.get('text') ?? '').trim().slice(0, 5000);
    if (!text) return NextResponse.json({ ok: false, error: 'text is empty' }, { status: 400 });

    const language = normalizeLang(sp.get('lang') ?? sp.get('language'));
    const take = await renderTake(text, language);
    return NextResponse.json({
      ok: true,
      playUrl: `/api/files/${take.rel}`,
      bytes: take.bytes,
      engine: take.engine,
      voice: take.voice,
      language,
      note: `${take.engine} · ${take.voice}`,
    });
  } catch (err) {
    const message = (err as Error)?.message ?? String(err);
    await log('voice', `Voice generation failed: ${message}`, 'error').catch(() => undefined);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    promotionId?: string;
    productId?: string;
    productName?: string;
    language?: string;
    voiceStyle?: string;
    text?: string;
    script?: string;
  };
  const action = body.action ?? 'generate';

  try {
    if (action === 'settings') {
      const language = normalizeLang(body.language);
      const voiceStyle = normalizeStyle(body.voiceStyle) as
        | 'professional'
        | 'friendly'
        | 'energetic'
        | 'calm'
        | 'advertising';
      await updateDB((db) => {
        db.settings.voice = { ...db.settings.voice, language, voiceStyle };
        return undefined;
      });
      return NextResponse.json({ ok: true, message: `Voice set to ${language.toUpperCase()} · ${voiceStyle}`, language, voiceStyle });
    }

    if (action === 'generate') {
      const db = await readDB();
      const promo = body.promotionId ? db.promotions.find((p) => p.id === body.promotionId) : db.promotions[0];
      const blueprintScript = promo ? db.blueprints?.[promo.id]?.voiceoverScript : Object.values(db.blueprints ?? {})[0]?.voiceoverScript;
      const script =
        (body.text ?? body.script ?? '').trim() ||
        (blueprintScript ?? '').trim() ||
        (promo ? `${promo.productName} — aaj ka best pick, abhi order karein.` : '');
      if (!script) {
        return NextResponse.json({ ok: false, error: 'No script to speak — add a voiceover script first.' }, { status: 400 });
      }

      const language = normalizeLang(body.language ?? db.settings.voice?.language);
      const take = await renderTake(script.slice(0, 5000), language);

      if (promo) {
        await updateDB((d) => {
          const target = d.promotions.find((p) => p.id === promo.id);
          if (target) {
            target.content = {
              ...target.content,
              voiceoverGenerated: true,
              voiceoverFile: take.rel,
              voiceProvider: take.engine,
            };
          }
          return undefined;
        });
      }

      await log('voice', `Voiceover rendered (${language}): ${take.rel} — ${take.engine}`, 'success').catch(() => undefined);
      return NextResponse.json({
        ok: true,
        message: `Voiceover ready (${Math.round(take.bytes / 1024)} KB) — ${take.voice}`,
        playUrl: `/api/files/${take.rel}`,
        file: take.rel,
        bytes: take.bytes,
        engine: take.engine,
        voice: take.voice,
        language,
      });
    }

    return NextResponse.json({ ok: false, error: `unknown action '${action}'` }, { status: 400 });
  } catch (err) {
    const message = (err as Error)?.message ?? String(err);
    await log('voice', `Voice action '${action}' failed: ${message}`, 'error').catch(() => undefined);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
