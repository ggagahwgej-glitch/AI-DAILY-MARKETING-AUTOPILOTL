import fs from 'fs/promises';
import path from 'path';
import { readDB, updateDB, log, AUDIO_DIR, hashId } from '@/lib/store';
import { executeWithFallback } from '@/lib/providers/manager';
import { streamElements, ttsmaker, synthVoiceLines, VOICE_LANGUAGES, voiceStyleDescription, type VoiceOutput } from '@/lib/providers/voice';
import { buildBlueprint } from '@/lib/video/blueprint';
import { runFfmpeg } from '@/lib/video/assemble';
import { voiceLinesForBlueprint, splitScriptIntoLines } from '@/lib/video/voiceSync';
import { ensurePromotion } from '@/lib/promotion';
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

  // Preferred path — PER-SCENE-LINE synthesis (voice-driven sync). The line
  // for each scene is synthesized separately; assembly then rebuilds scene
  // durations from the measured line lengths so voice/picture never drift.
  // Custom script text is split per sentence and mapped onto the scene slots
  // in order (last slot = CTA end card).
  const slots = blueprint.scenes.length + 1;
  let linePlan = voiceLinesForBlueprint(blueprint);
  // Unedited script (the Voice Studio sends the blueprint script verbatim)
  // keeps the EXACT per-scene lines; only genuinely edited text falls back
  // to sentence-splitting mapped proportionally onto the scene slots.
  if (body.text && body.text.trim() !== blueprint.voiceoverScript.trim()) {
    const sentences = splitScriptIntoLines(body.text);
    linePlan = sentences.map((text, i) => ({
      sceneIndex: Math.min(slots - 1, Math.floor((i * slots) / Math.max(1, sentences.length))),
      text,
    }));
  }
  if (linePlan.length > 0) {
    const synced = await synthVoiceLines(linePlan.map((l) => l.text), settings);
    if (synced) {
      const base = `${rec.selectionDate}-${hashId(rec.id)}`;
      const segRelPaths: string[] = [];
      const segScenes: number[] = [];
      const segAbsPaths: string[] = [];
      for (let i = 0; i < linePlan.length; i++) {
        const fileName = `${base}-seg${String(i).padStart(2, '0')}.${synced.ext || 'mp3'}`;
        const abs = path.join(AUDIO_DIR, fileName);
        await fs.writeFile(abs, synced.segments[i]);
        segAbsPaths.push(abs);
        segRelPaths.push(path.join('audio', fileName));
        segScenes.push(linePlan[i].sceneIndex);
      }
      // Joined single file (download/preview) via ffmpeg concat re-encode.
      const joinedName = `${base}.mp3`;
      const joinedAbs = path.join(AUDIO_DIR, joinedName);
      let relPath: string | null = path.join('audio', joinedName);
      try {
        const listAbs = path.join(AUDIO_DIR, `${base}-concat.txt`);
        await fs.writeFile(listAbs, segAbsPaths.map((p) => `file '${p}'`).join('\n'));
        const cc = await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listAbs, '-c:a', 'libmp3lame', '-b:a', '128k', joinedAbs]);
        if (cc.code !== 0) relPath = segRelPaths[0] ?? null;
      } catch {
        relPath = segRelPaths[0] ?? null;
      }
      await updateDB((d) => {
        const r = d.promotions.find((p) => p.id === rec.id);
        if (r) {
          r.content.voiceoverGenerated = true;
          r.content.voiceoverFile = relPath;
          r.content.voiceoverSegmentFiles = segRelPaths;
          r.content.voiceoverSegmentScenes = segScenes;
          r.content.voiceProvider = synced.provider;
        }
        return undefined;
      });
      await log('voice', `Voiceover generated via ${synced.provider} — ${linePlan.length} scene-synced lines`, 'success');
      return ok({
        message: `Voiceover ready (${synced.provider} — ${linePlan.length} scene-synced lines; video timing will follow the voice).`,
        voiceover: { relPath, segmentFiles: segRelPaths, segmentScenes: segScenes, provider: synced.provider },
        attempts: synced.attempts,
        script,
      });
    }
    // fall through to whole-script synthesis
  }

  const result = await executeWithFallback<VoiceOutput & { provider: string }>('voice', [
    { info: streamElements.info, run: async () => ({ ...(await streamElements.run(script, settings)), provider: 'StreamElements TTS' }) },
    { info: ttsmaker.info, run: async () => ({ ...(await ttsmaker.run(script, settings)), provider: 'TTSMaker' }) },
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
        r.content.voiceoverSegmentFiles = null;
        r.content.voiceoverSegmentScenes = null;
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
