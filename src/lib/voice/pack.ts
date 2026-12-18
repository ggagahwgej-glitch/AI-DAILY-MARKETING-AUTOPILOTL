/**
 * MIA — the ONE female voice pack for every video voiceover.
 *
 * Owner's brief: a single female voice, human like ElevenLabs/TikTok/Gemini,
 * NEVER robotic, used for all video audio. So this module owns the whole
 * voice identity and the quality pipeline:
 *
 *   1. ENGINE (best available, all human-grade neural):
 *        Gemini TTS (free tier, when GEMINI_API_KEY is set) → the closest
 *        thing to the "Gemini voice" the owner asked for.
 *        Microsoft Edge Neural TTS (keyless, free) — female neural voices
 *        ONLY. The old pipeline's male-voice and local-synth fallbacks are
 *        banned here: a silent voiceover is better than a robot voice.
 *   2. PROSODY: the script is synthesized sentence by sentence with tiny
 *      rate variation and natural 130ms breaths between sentences — this is
 *      what kills the "one long flat TTS line" feel.
 *   3. STUDIO POLISH (ffmpeg): high-pass, warmth + presence EQ, gentle
 *      compression, de-clip, 44.1 kHz, loudness-normalized to -16 LUFS —
 *      the same treatment a human voiceover would get.
 */

import { EdgeTTS } from 'node-edge-tts';
import os from 'os';
import fs from 'fs/promises';
import path from 'path';
import { runFfmpeg } from '../video/assemble';

export interface VoicePackIdentity {
  id: string;
  name: string;
  tagline: string;
  /** Neural female voices tried in order (all female — non-negotiable). */
  edgeVoices: string[];
  /** Gemini TTS preset voice (used when GEMINI_API_KEY is set). */
  geminiVoice: string;
}

export const VOICE_PACK: VoicePackIdentity = {
  id: 'mia',
  name: 'MIA',
  tagline: 'Natural Indian-English female voice — human, never robotic',
  // Swara = warm conversational Indian English; Jenny = international
  // "TikTok narrator" polish; Neerja = the expressive Indian classic.
  edgeVoices: ['en-IN-SwaraNeural', 'en-US-JennyNeural', 'en-IN-NeerjaNeural'],
  geminiVoice: 'Aoede',
};

export interface VoicePackOutput {
  audio: Buffer;
  ext: 'mp3';
  engine: string;
  voice: string;
}

// ── Gemini TTS (optional upgrade — free tier) ───────────────────────────────

async function geminiTtsPcm(text: string): Promise<Buffer> {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) throw new Error('no GEMINI_API_KEY');
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_PACK.geminiVoice } } },
      },
    }),
    cache: 'no-store',
  });
  const j = (await res.json()) as {
    candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[];
    error?: { message?: string };
  };
  const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData?.data) throw new Error(j.error?.message ?? 'Gemini TTS returned no audio');
  return Buffer.from(part.inlineData.data, 'base64'); // 24 kHz mono s16le PCM
}

// ── Edge neural TTS (keyless) — female only, raw PCM for the polish chain ──

const EDGE_PCM_FORMAT = 'raw-24khz-16bit-mono-pcm';

async function edgeTtsPcm(text: string, voice: string, rate = '+0%', outputFormat = EDGE_PCM_FORMAT): Promise<Buffer> {
  const tts = new EdgeTTS({ voice, lang: 'en-IN', outputFormat, rate, timeout: 25000 });
  const chunks: Buffer[] = [];
  for await (const part of tts.streamAudio(text)) {
    if (Buffer.isBuffer(part)) chunks.push(part);
  }
  const audio = Buffer.concat(chunks);
  if (audio.length < 2048) throw new Error(`Edge TTS returned empty audio (${voice})`);
  return audio;
}

// ── Prosody: sentence-wise synthesis with natural breaths ──────────────────

export function splitSentences(script: string): string[] {
  return script
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const SILENCE_16K = (ms: number) => Buffer.alloc(Math.round(24000 * 2 * (ms / 1000))); // 24 kHz s16le silence

async function synthPcmSegmented(
  text: string,
  engine: (segment: string, index: number) => Promise<Buffer>,
): Promise<Buffer> {
  const sentences = splitSentences(text);
  const parts: Buffer[] = [];
  for (let i = 0; i < sentences.length; i++) {
    let seg: Buffer | null = null;
    for (let attempt = 0; attempt < 2 && !seg; attempt++) {
      try {
        seg = await engine(sentences[i], i);
      } catch {
        if (attempt === 1) throw new Error(`segment ${i + 1} failed`);
      }
    }
    parts.push(seg!);
    if (i < sentences.length - 1) parts.push(SILENCE_16K(130)); // a human breath
  }
  return Buffer.concat(parts);
}

// ── Studio polish — the difference between "TTS" and "voiceover" ──────────

async function polishPcmToMp3(pcm: Buffer): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mia-'));
  const inPcm = path.join(dir, 'in.pcm');
  const outMp3 = path.join(dir, 'out.mp3');
  await fs.writeFile(inPcm, pcm);
  try {
    const res = await runFfmpeg([
      '-y',
      '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', inPcm,
      '-af',
      [
        'highpass=f=75',                      // kill rumble
        'bass=g=1.6:f=140:width_type=q',      // warmth
        'treble=g=2.4:f=3200:width_type=q',   // presence / intelligibility
        'acompressor=threshold=-19dB:ratio=3:attack=8:release=120:makeup=2.5',
        'adeclip',
        'aresample=44100',
        'loudnorm=I=-16:TP=-1.5:LRA=11',      // broadcast loudness
      ].join(','),
      '-ac', '1', '-ar', '44100', '-b:a', '192k', outMp3,
    ]);
    if (res.code !== 0) throw new Error(`polish ffmpeg failed (${res.code})`);
    return await fs.readFile(outMp3);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

// ── The one entry point — every video voiceover goes through here ──────────

/**
 * Synthesize `script` in the MIA voice pack. Returns polished 44.1 kHz mp3.
 * Throws (never returns a robot voice) when no human-grade engine is
 * reachable — callers treat that as a voiceless video, which the owner
 * prefers over anything synthetic-sounding.
 */
export async function synthesizeVoicePack(script: string): Promise<VoicePackOutput> {
  const text = script.trim();
  if (!text) throw new Error('empty voiceover script');

  // 1) Gemini TTS — the premium engine when the key exists.
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) {
    try {
      const pcm = await synthPcmSegmented(text, (seg) => geminiTtsPcm(seg));
      return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'gemini-tts', voice: VOICE_PACK.geminiVoice };
    } catch {
      /* fall through to Edge neural */
    }
  }

  // 2) Edge neural — female voices only, in order. Tiny per-sentence rate
  //    variation (±2%) for natural prosody; no male fallback ever. Raw PCM
  //    feeds the polish chain best, but if Edge refuses the PCM format we
  //    degrade to high-bitrate mp3 (still neural, still polished).
  let lastErr: Error | null = null;
  for (const voice of VOICE_PACK.edgeVoices) {
    const rates = ['+2%', '+0%', '+1%', '+0%', '-1%'];
    for (const mode of ['pcm', 'mp3'] as const) {
      try {
        const synth = (seg: string, i: number) =>
          mode === 'pcm'
            ? edgeTtsPcm(seg, voice, rates[i % rates.length])
            : edgeTtsPcm(seg, voice, rates[i % rates.length], 'audio-24khz-96kbitrate-mono-mp3');
        const raw = await synthPcmSegmented(text, synth);
        const audio = mode === 'pcm'
          ? await polishPcmToMp3(raw)
          : await polishMp3ToMp3(raw);
        return { audio, ext: 'mp3', engine: `edge-neural-${mode}`, voice };
      } catch (err) {
        lastErr = err as Error;
      }
    }
  }
  throw lastErr ?? new Error('all voice engines failed');
}

/** Re-master already-compressed mp3 through the same studio chain. */
async function polishMp3ToMp3(mp3: Buffer): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mia-'));
  const inMp3 = path.join(dir, 'in.mp3');
  const outMp3 = path.join(dir, 'out.mp3');
  await fs.writeFile(inMp3, mp3);
  try {
    const res = await runFfmpeg([
      '-y', '-i', inMp3,
      '-af', 'highpass=f=75,bass=g=1.6:f=140:width_type=q,treble=g=2.4:f=3200:width_type=q,acompressor=threshold=-19dB:ratio=3:attack=8:release=120:makeup=2.5,adeclip,aresample=44100,loudnorm=I=-16:TP=-1.5:LRA=11',
      '-ac', '1', '-ar', '44100', '-b:a', '192k', outMp3,
    ]);
    if (res.code !== 0) throw new Error(`polish ffmpeg failed (${res.code})`);
    return await fs.readFile(outMp3);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** What the dashboard shows for the voice pack card. */
export function voicePackStatus(): { identity: VoicePackIdentity; engine: string } {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
  return { identity: VOICE_PACK, engine: hasGemini ? 'Gemini TTS (premium)' : 'Edge Neural (free)' };
}
