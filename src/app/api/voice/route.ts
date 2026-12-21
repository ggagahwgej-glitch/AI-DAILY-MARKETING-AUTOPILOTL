import fs from 'fs/promises';
import path from 'path';
import { readDB, updateDB, log, AUDIO_DIR, hashId, persistDataFile } from '@/lib/store';
import { VOICE_LANGUAGES, voiceStyleDescription, miaVoice, type VoiceOutput } from '@/lib/providers/voice';
import { buildBlueprint } from '@/lib/video/blueprint';
import { ensurePromotion } from '@/lib/promotion';
import { fail, ok } from '@/lib/api';
import type { VoiceSettings } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 240;

// MIA (our own engine) is the ONLY voice synthesizer — one human female voice.
// The old StreamElements Brian/Amy + TTSMaker chains are BANNED (male/robotic).
const PROVIDER_LABEL = 'MIA (our own engine)';

/**
 * Synthesize with MIA, write the mp3 AND push it to shared storage BEFORE
 * returning — lambdas don't share a disk, so storage is the only place the
 * file survives ("supabase me rakhna taki gum na ho").
 */
async function generateVoiceover(recId: string, selectionDate: string, script: string, settings: VoiceSettings): Promise<{ relPath: string; note: string; bytes: number }> {
  const out: VoiceOutput = await miaVoice.run(script, settings);
  // UNIQUE filename per generation — a fixed name gets cached by other lambdas
  // (readDataFile keeps a local copy) and the player would serve the PREVIOUS
  // take ("galat text bol raha hai" bug). Timestamp suffix = always fresh.
  const fileName = `${selectionDate}-${hashId(recId)}-${Date.now().toString(36)}.mp3`;
  const abs = path.join(AUDIO_DIR, fileName);
  await fs.mkdir(AUDIO_DIR, { recursive: true });
  await fs.writeFile(abs, out.audio);
  const relPath = path.join('audio', fileName);
  await persistDataFile(relPath); // blocking — durable before response
  return {
    relPath,
    note: out.note + (out.causes?.length ? ` · fallbacks: ${out.causes.join(' | ')}` : ''),
    bytes: out.audio.length,
  };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  // ?generate=1&text=…[&lang=hi] — runs the REAL full path (synth + save + storage).
  if (url.searchParams.get('generate')) {
    const text = (url.searchParams.get('text') ?? '').slice(0, 5000) || 'Hello, this is MIA speaking from our own voice engine.';
    const language: VoiceSettings['language'] = url.searchParams.get('lang') === 'hi' ? 'hi' : 'en';
    try {
      const out = await generateVoiceover('live-test', new Date().toISOString().slice(0, 10), text, { language, voiceStyle: 'professional', voiceId: null, provider: 'mia' });
      return ok({
        message: `Voiceover ready (${PROVIDER_LABEL} — ${out.note}).`,
        provider: PROVIDER_LABEL,
        note: out.note,
        bytes: out.bytes,
        relPath: out.relPath,
        playUrl: `/api/files/${out.relPath.replace(/\\/g, '/')}`,
        textPreview: text.slice(0, 120),
      });
    } catch (err) {
      return fail(`MIA synthesis failed: ${String((err as Error)?.message ?? err)}`);
    }
  }
  const db = await readDB();
  return ok({
    languages: VOICE_LANGUAGES,
    styles: ['professional', 'friendly', 'energetic', 'calm', 'advertising'],
    current: db.settings.voice,
    description: voiceStyleDescription(db.settings.voice),
    engine: PROVIDER_LABEL,
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    action: 'generate' | 'settings' | 'script';
    promotionId: string;
    productId?: string;
    productName?: string;
    language?: VoiceSettings['language'];
    voiceStyle?: VoiceSettings['voiceStyle'];
    voiceId?: string;
    provider?: string;
    text?: string;
  };
  const resolved = await ensurePromotion(body);
  if ('error' in resolved) return fail(resolved.error);
  const { rec, db, product } = resolved;

  if (body.action === 'settings') {
    await updateDB((d) => {
      // English + Hindi only — legacy 'bn'/'as' values collapse to 'en'.
      if (body.language === 'hi' || body.language === 'en') d.settings.voice.language = body.language;
      if (body.voiceStyle) d.settings.voice.voiceStyle = body.voiceStyle;
      if (body.voiceId !== undefined) d.settings.voice.voiceId = body.voiceId;
      if (body.provider) d.settings.voice.provider = body.provider;
      return undefined;
    });
    return ok({ message: 'Voice settings saved.' });
  }

  const blueprint =
    db.blueprints[rec.id] ??
    buildBlueprint(product, db.website, db.settings.video.style, db.settings.video.durationSec, undefined, body.language === 'hi' ? 'hi' : 'en');
  let script = body.text ?? blueprint.voiceoverScript;
  if (!body.text) {
    // Hook Script Writer AI — the full retention script ("poora video hook").
    // Falls back to the blueprint script when no AI engine is reachable.
    try {
      const { generateHookScript } = await import('@/lib/video/hookScript');
      const hook = await generateHookScript([product], db.website.name || 'our store', {
        language: body.language === 'hi' ? 'hi' : 'en',
        durationSec: db.settings.video.durationSec ?? 30,
      });
      if (hook.full.trim()) script = hook.full.slice(0, 1500);
    } catch {
      /* blueprint script stands */
    }
  }

  if (body.action === 'script') {
    return ok({ script, blueprint });
  }

  // ── TTS via MIA (our own engine) ──────────────────────────────────────────
  const settings: VoiceSettings = {
    ...db.settings.voice,
    language: body.language === 'hi' ? 'hi' : 'en',
    voiceStyle: body.voiceStyle ?? db.settings.voice.voiceStyle,
    voiceId: body.voiceId ?? db.settings.voice.voiceId,
  };

  try {
    const out = await generateVoiceover(rec.id, rec.selectionDate, script, settings);
    await updateDB((d) => {
      const r = d.promotions.find((p) => p.id === rec.id);
      if (r) {
        r.content.voiceoverGenerated = true;
        r.content.voiceoverFile = out.relPath;
        r.content.voiceProvider = `${PROVIDER_LABEL} — ${out.note}`;
      }
      return undefined;
    });
    await log('voice', `Voiceover generated via ${PROVIDER_LABEL} (${out.note})`, 'success');
    return ok({
      message: `Voiceover ready (${PROVIDER_LABEL} — ${out.note}).`,
      voiceover: { relPath: out.relPath, provider: PROVIDER_LABEL },
      attempts: [{ provider: PROVIDER_LABEL, ok: true, message: out.note }],
      script,
    });
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    await log('voice', `MIA synthesis failed: ${msg}`, 'warn');
    return ok({
      message: `MIA synthesis failed (${msg}). Use the manual fallback below — download the script, record it (or use the browser speech preview), then upload the audio.`,
      attempts: [{ provider: PROVIDER_LABEL, ok: false, message: msg }],
      manualFallback: { provider: 'Script + Manual Voiceover', website: '', message: 'Download the script and upload your recording — it will be mixed into the final video.' },
      script,
    });
  }
}
