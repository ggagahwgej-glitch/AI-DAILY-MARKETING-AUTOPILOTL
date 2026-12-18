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

export async function GET(req: Request) {
  const url = new URL(req.url);
  // ?generate=1&text=… — direct synthesis test (JSON proof: engine + bytes).
  if (url.searchParams.get('generate')) {
    const text = (url.searchParams.get('text') ?? '').slice(0, 5000) || 'Hello, this is MIA speaking from our own voice engine.';
    try {
      const out: VoiceOutput = await miaVoice.run(text, { language: 'en', voiceStyle: 'professional', voiceId: null, provider: 'mia' });
      return ok({
        message: `Voiceover ready (${PROVIDER_LABEL} — ${out.note}).`,
        provider: PROVIDER_LABEL,
        note: out.note,
        bytes: out.audio.length,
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

  const blueprint = db.blueprints[rec.id] ?? buildBlueprint(product, db.website, db.settings.video.style, db.settings.video.durationSec);
  const script = body.text ?? blueprint.voiceoverScript;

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
    const out = await miaVoice.run(script, settings);
    const fileName = `${rec.selectionDate}-${hashId(rec.id)}.mp3`;
    const abs = path.join(AUDIO_DIR, fileName);
    await fs.writeFile(abs, out.audio);
    const relPath = path.join('audio', fileName);
    // Push to shared storage IMMEDIATELY — lambdas don't share a disk, so the
    // file must be durable before this response returns (no post-response work).
    await persistDataFile(relPath);
    await updateDB((d) => {
      const r = d.promotions.find((p) => p.id === rec.id);
      if (r) {
        r.content.voiceoverGenerated = true;
        r.content.voiceoverFile = relPath;
        r.content.voiceProvider = `${PROVIDER_LABEL} — ${out.note}`;
      }
      return undefined;
    });
    await log('voice', `Voiceover generated via ${PROVIDER_LABEL} (${out.note})`, 'success');
    return ok({
      message: `Voiceover ready (${PROVIDER_LABEL} — ${out.note}).`,
      voiceover: { relPath, provider: PROVIDER_LABEL },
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
