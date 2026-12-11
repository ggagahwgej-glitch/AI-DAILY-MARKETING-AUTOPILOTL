import fs from 'fs/promises';
import path from 'path';
import { readDB, updateDB, log, AUDIO_DIR, hashId } from '@/lib/store';
import { executeWithFallback } from '@/lib/providers/manager';
import { streamElements, elevenlabs, ttsmaker, azureSpeech, VOICE_LANGUAGES, voiceStyleDescription, type VoiceOutput } from '@/lib/providers/voice';
import { buildBlueprint } from '@/lib/video/blueprint';
import { fail, ok } from '@/lib/api';
import type { VoiceSettings } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET() {
  const db = await readDB();
  return ok({
    languages: VOICE_LANGUAGES,
    styles: ['professional', 'friendly', 'energetic', 'calm', 'advertising'],
    current: db.settings.voice,
    description: voiceStyleDescription(db.settings.voice),
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    action: 'generate' | 'settings' | 'script';
    promotionId: string;
    language?: VoiceSettings['language'];
    voiceStyle?: VoiceSettings['voiceStyle'];
    voiceId?: string;
    provider?: string;
    text?: string;
  };
  const db = await readDB();
  const rec = db.promotions.find((p) => p.id === body.promotionId);
  if (!rec) return fail('Promotion not found — select a product first');
  const product = db.products.find((p) => p.id === rec.productId);
  if (!product) return fail('Product missing from catalogue');

  if (body.action === 'settings') {
    await updateDB((d) => {
      if (body.language) d.settings.voice.language = body.language;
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

  // ── TTS via provider chain ─────────────────────────────────────────────────
  const settings = { ...db.settings.voice, language: body.language ?? db.settings.voice.language, voiceStyle: body.voiceStyle ?? db.settings.voice.voiceStyle, voiceId: body.voiceId ?? db.settings.voice.voiceId };

  const result = await executeWithFallback<VoiceOutput & { provider: string }>('voice', [
    { info: streamElements.info, run: async () => ({ ...(await streamElements.run(script, settings)), provider: 'StreamElements TTS' }) },
    { info: ttsmaker.info, run: async () => ({ ...(await ttsmaker.run(script, settings)), provider: 'TTSMaker' }) },
    { info: elevenlabs.info, run: async () => ({ ...(await elevenlabs.run(script, settings)), provider: 'ElevenLabs' }) },
    { info: azureSpeech.info, run: async () => ({ ...(await azureSpeech.run(script, settings)), provider: 'Azure Speech' }) },
  ]);

  if (result.ok && result.value) {
    const fileName = `${rec.selectionDate}-${hashId(rec.id)}.mp3`;
    const abs = path.join(AUDIO_DIR, fileName);
    await fs.writeFile(abs, result.value.audio);
    const relPath = path.join('audio', fileName);
    await updateDB((d) => {
      const r = d.promotions.find((p) => p.id === rec.id);
      if (r) {
        r.content.voiceoverGenerated = true;
        r.content.voiceoverFile = relPath;
        r.content.voiceProvider = result.value!.provider;
      }
      return undefined;
    });
    await log('voice', `Voiceover generated via ${result.value.provider} (${result.value.note})`, 'success');
    return ok({
      message: `Voiceover ready (${result.value.provider} — ${result.value.note}).`,
      voiceover: { relPath, provider: result.value.provider },
      attempts: result.attempts,
      script,
    });
  }

  return ok({
    message: 'No voice provider is configured. Download the script, record it (or use the browser speech preview), then upload the audio file below.',
    attempts: result.attempts,
    manualFallback: result.manualFallback ?? { provider: 'Script + Manual Voiceover', website: '', message: 'Download the script and upload your recording.' },
    script,
  });
}
