/**
 * MIA — the ONE female voice pack for every video voiceover.
 *
 * Owner's brief: a single female voice, human like ElevenLabs/TikTok/Gemini,
 * NEVER robotic, used for all video audio. So this module owns the whole
 * voice identity and the quality pipeline:
 *
 *   1. ENGINE (best available, all human-grade neural, in order):
 *        Gemini TTS (free tier, when GEMINI_API_KEY is set) — the "Gemini
 *        voice" class the owner named.
 *        Microsoft Edge Neural TTS — female neural voices ONLY, with a short
 *        per-call budget (its WebSocket is unreliable from serverless).
 *        StreamElements Polly (Raveena — en-IN female) — plain HTTPS, the
 *        dependable floor that always works without a key.
 *        The old pipeline's male-voice and local-synth fallbacks are banned
 *        here: a silent voiceover is better than a robot voice.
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
import { runFfmpeg } from '../video/ffmpeg';
import { synthesizeLocalPcm, localEngineStatus, MIA_LOCAL } from './local';
import { resolveSecret } from '../store';

// node-edge-tts can leak unhandled rejections when its WebSocket cannot
// connect (e.g. blocked egress) — on modern Node that KILLS the process,
// surfacing as a platform 500 outside any try/catch. Shield the process so
// the awaited promise can fail normally into our engine fallbacks.
let shielded = false;
function shieldProcess(): void {
  if (shielded) return;
  shielded = true;
  process.on('unhandledRejection', () => {
    /* engine-internal leak — the owning await already failed or timed out */
  });
  process.on('uncaughtException', () => {
    /* engine-internal leak — keep the function alive */
  });
}

/** Bound any engine attempt so a hang can never eat the function budget. */
function withDeadline<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export interface VoicePackIdentity {
  id: string;
  name: string;
  tagline: string;
  /** Neural female voices tried in order (all female — non-negotiable). */
  edgeVoices: string[];
  /** Gemini TTS preset voice (used when GEMINI_API_KEY is set). */
  geminiVoice: string;
  /** StreamElements Polly voice — the keyless dependable floor. */
  streamelementsVoice: string;
}

export const VOICE_PACK: VoicePackIdentity = {
  id: 'mia',
  name: 'MIA',
  tagline: 'Natural Indian-English female voice — human, never robotic',
  // Swara = warm conversational Indian English; Jenny = international
  // "TikTok narrator" polish; Neerja = the expressive Indian classic.
  edgeVoices: ['en-IN-SwaraNeural', 'en-US-JennyNeural', 'en-IN-NeerjaNeural'],
  geminiVoice: 'Aoede',
  streamelementsVoice: 'Raveena', // Polly en-IN female
};

export interface VoicePackOutput {
  audio: Buffer;
  ext: 'mp3';
  engine: string;
  voice: string;
  /** Diagnostic: earlier engines that failed before this one won. */
  causes?: string[];
}

// ── Gemini TTS (optional upgrade — free tier) ───────────────────────────────

/** Style directive that turns flat TTS into human conversation (owner wants
 *  "saas lene jesa feel" — natural pauses, breaths, friendly tone). */
const HUMAN_STYLE =
  'In a warm, friendly, human conversational voice — relaxed natural pacing, gentle pauses, soft breaths between thoughts, expressive but never an announcer or robot — say: ';

/**
 * Task-39 — the INDIAN LADKI voice directive (owner: "hindi language
 * perfectly Indian jesa bole… English word ekdum badhiya… Energy hai hi nahi").
 * Hindi words must sound natively INDIAN (not foreign), English words perfect,
 * and the delivery must be BRIGHT and ENERGETIC — no breath noises, no dead air.
 */
const HINGLISH_STYLE =
  'Speak as a cheerful, energetic young Indian woman — bright, smiling, full of life, like a popular Hindi content creator talking to her friends. ' +
  'Say this in natural Indian Hinglish (Hindi and English mixed): every HINDI word with a perfect, native Indian Hindi accent exactly the way Indians actually speak Hindi (never foreign-accented Hindi), and every ENGLISH word in perfect, clear, confident English. ' +
  'Smooth lively flow with NO long pauses and NO audible breath sounds — just bright, sweet, energetic speech: ';

/** Resolve the Gemini key from Vercel env OR the dashboard Providers secret
 *  store (resolveSecret checks both) — a key pasted in the dashboard must
 *  switch Gemini TTS on exactly like an env key. */
async function geminiKey(): Promise<string | null> {
  return (await resolveSecret('GEMINI_API_KEY')) ?? (await resolveSecret('GOOGLE_API_KEY'));
}

// ── ElevenLabs (owner: "Eleven lab jesa human nahi ho sakta kya?") ──────────
// The premium human engine. The key is PASTED in the Providers page
// (ELEVENLABS_API_KEY — stored in our Supabase secret store, never in code);
// optional ELEVENLABS_VOICE_ID / ELEVENLABS_MODEL overrides.

async function elevenKey(): Promise<string | null> {
  return (await resolveSecret('ELEVENLABS_API_KEY')) ?? process.env.ELEVENLABS_API_KEY ?? null;
}

const ELEVEN_VOICE_DEFAULT = '21m00Tcm4TlvDq8ikWAM'; // Rachel — premade human female

let elevenVoiceId: string | null = null;
/**
 * Free-tier ElevenLabs keys CANNOT use premade LIBRARY voices via the API
 * (402 paid_plan_required — owner's exact case) — but they CAN use voices
 * that live in their OWN account (VoiceLab / cloned / designed). So ask the
 * account what voices it owns and prefer one of those; premade Rachel remains
 * the default for paid keys.
 */
async function elevenVoice(key: string): Promise<string> {
  if (elevenVoiceId) return elevenVoiceId;
  const override = (await resolveSecret('ELEVENLABS_VOICE_ID')) || process.env.ELEVENLABS_VOICE_ID;
  if (override) return (elevenVoiceId = override);
  try {
    const res = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key }, cache: 'no-store' });
    if (res.ok) {
      const j = (await res.json()) as { voices?: Array<{ voice_id?: string; category?: string }> };
      const own = (j.voices ?? []).find((v) => v.voice_id && v.category && v.category !== 'premade');
      if (own?.voice_id) return (elevenVoiceId = own.voice_id);
    }
  } catch {
    /* fall through to premade */
  }
  return (elevenVoiceId = ELEVEN_VOICE_DEFAULT);
}

async function elevenTtsPcm(text: string): Promise<Buffer> {
  const key = await elevenKey();
  if (!key) throw new Error('no ELEVENLABS_API_KEY');
  const voiceId = await elevenVoice(key);
  // Model names/tiers drift — try the override first, then current models.
  // (402 is about the VOICE, not the model — fail fast to the next engine.)
  const models = [process.env.ELEVENLABS_MODEL, 'eleven_multilingual_v2', 'eleven_flash_v2_5'].filter(Boolean) as string[];
  let lastErr = '';
  for (const model of models) {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=pcm_24000`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'xi-api-key': key },
      body: JSON.stringify({
        text,
        model_id: model,
        voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true },
      }),
    });
    if (res.ok) {
      const ab = await res.arrayBuffer();
      if (ab.byteLength >= 480) return Buffer.from(ab); // raw 24 kHz mono s16le PCM
      lastErr = 'ElevenLabs returned empty audio';
      continue;
    }
    lastErr = `ElevenLabs ${res.status}: ${(await res.text()).slice(0, 160)}`;
    if (res.status === 402) {
      // library-voice block — clear the cached pick so a fixed voice gets retried
      elevenVoiceId = null;
      throw new Error(lastErr);
    }
  }
  throw new Error(lastErr || 'ElevenLabs failed');
}

// ── Speechify (owner: "SPEECHIFY_API_KEY bhi lagana chahta hu") ─────────────
// The premium backup human engine: when ElevenLabs' monthly limit runs out,
// the voice stays HUMAN. Same key-paste flow (Providers page).

async function speechifyKey(): Promise<string | null> {
  return (await resolveSecret('SPEECHIFY_API_KEY')) ?? process.env.SPEECHIFY_API_KEY ?? null;
}

let speechifyVoiceId: string | null = null;
async function speechifyVoice(key: string): Promise<string> {
  if (speechifyVoiceId) return speechifyVoiceId;
  const override = (await resolveSecret('SPEECHIFY_VOICE_ID')) || process.env.SPEECHIFY_VOICE_ID;
  if (override) return (speechifyVoiceId = override);
  try {
    const res = await fetch('https://api.sws.speechify.com/v1/voices', {
      headers: { Authorization: `Bearer ${key}` },
      cache: 'no-store',
    });
    if (res.ok) {
      const list = (await res.json()) as Array<{ id?: string; gender?: string }>;
      const female = Array.isArray(list) ? list.find((v) => v.id && (v.gender ?? '').toLowerCase() === 'female') : null;
      if (female?.id) return (speechifyVoiceId = female.id);
    }
  } catch {
    /* fall through to the default voice */
  }
  return (speechifyVoiceId = 'geffen_32'); // classic Speechify premade
}

async function speechifyTtsPcm(text: string): Promise<Buffer> {
  const key = await speechifyKey();
  if (!key) throw new Error('no SPEECHIFY_API_KEY');
  const voice = await speechifyVoice(key);
  const res = await fetch('https://api.sws.speechify.com/v1/audio/speech', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      input: text,
      voice_id: voice,
      audio_format: 'wav',
      model: process.env.SPEECHIFY_MODEL || 'simba-multilingual', // Hinglish-capable
    }),
  });
  if (!res.ok) throw new Error(`Speechify ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const ct = res.headers.get('content-type') || '';
  let wav: Buffer;
  if (ct.includes('json')) {
    const j = (await res.json()) as { audio_data?: string };
    if (!j.audio_data) throw new Error('Speechify returned no audio_data');
    wav = Buffer.from(j.audio_data, 'base64');
  } else {
    wav = Buffer.from(await res.arrayBuffer());
  }
  return await audioToPcm24k(wav); // → 24 kHz mono s16le (the shaping format)
}

async function geminiTtsPcm(text: string, voiceOverride?: string, stylePrefix?: string): Promise<Buffer> {
  const key = await geminiKey();
  if (!key) throw new Error('no GEMINI_API_KEY');
  // Model names drift — try the env override first, then current + recent
  // Gemini TTS model names, moving on only when a name is rejected (404/400).
  // Each TTS model has its OWN free-tier bucket (10 req/day each) — the chain
  // spreads the load across every model that exists, multiplying daily capacity.
  const models = [
    process.env.GEMINI_TTS_MODEL,
    'gemini-2.5-flash-tts',
    'gemini-2.5-flash-preview-tts',
    'gemini-3-flash-preview-tts',
    'gemini-2.5-pro-preview-tts',
    'gemini-2.5-flash-preview-tts-12-2025',
  ].filter((m): m is string => Boolean(m));
  let lastErr = 'Gemini TTS returned no audio';
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: (stylePrefix ?? HUMAN_STYLE) + text }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceOverride || VOICE_PACK.geminiVoice } } },
          },
        }),
        cache: 'no-store',
      });
      const j = (await res.json()) as {
        candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[];
        error?: { message?: string };
      };
      const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (part?.inlineData?.data) return Buffer.from(part.inlineData.data, 'base64'); // 24 kHz mono s16le PCM
      lastErr = j.error?.message ?? `HTTP ${res.status}`;
      // Free tier: 3 requests PER MINUTE. Wait out the short window and retry
      // the same model once — this is the owner's daily engine, it must not
      // fall to the robotic fallback because of a 24-second window.
      if (/per minute/i.test(lastErr) && attempt === 0) {
        const m = /retry in ([0-9.]+)s/.exec(lastErr);
        const waitMs = Math.min(50000, Math.max(10000, ((m ? parseFloat(m[1]) : 25) + 8) * 1000));
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      break;
    }
    // Continue to the next model when the NAME is wrong OR when this model's
    // DAILY bucket is exhausted — every model carries its own 10/day bucket.
    if (/not found|NOT_FOUND|unknown model|deprecated|404/i.test(lastErr)) continue;
    if (/per day|per-day|daily limit|limit exceeded on Free Tier/i.test(lastErr)) continue;
    break;
  }
  throw new Error(lastErr);
}

// ── Edge neural TTS (keyless) — female only, raw PCM for the polish chain ──

const EDGE_PCM_FORMAT = 'raw-24khz-16bit-mono-pcm';

async function edgeTtsPcm(text: string, voice: string, rate = '+0%', outputFormat = EDGE_PCM_FORMAT): Promise<Buffer> {
  // Short budget: Edge's WebSocket is unreliable from serverless — fail fast
  // so the next engine can take over inside the function time limit.
  const tts = new EdgeTTS({ voice, lang: 'en-IN', outputFormat, rate, timeout: 9000 });
  const chunks: Buffer[] = [];
  for await (const part of tts.streamAudio(text)) {
    if (Buffer.isBuffer(part)) chunks.push(part);
  }
  const audio = Buffer.concat(chunks);
  if (audio.length < 2048) throw new Error(`Edge TTS returned empty audio (${voice})`);
  return audio;
}

// ── StreamElements Polly (keyless, plain HTTPS — the dependable floor) ─────

async function streamelementsMp3(text: string, voice = VOICE_PACK.streamelementsVoice): Promise<Buffer> {
  const url = `https://api.streamelements.com/kappa/v2/speech?voice=${encodeURIComponent(voice)}&text=${encodeURIComponent(text)}`;  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`StreamElements TTS ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2048) throw new Error('StreamElements TTS returned empty audio');
  return buf;
}

/**
 * Google Translate TTS (the gTTS engine) — keyless, natural human voices for
 * Hindi and English. ~180 char limit per request, so we chunk at word
 * boundaries and concatenate the mp3 frames (same codec per chunk).
 */
async function googleTranslateMp3(text: string, lang: 'hi' | 'en'): Promise<Buffer> {
  const pieces: string[] = [];
  for (const sentence of text.split(/(?<=[.!?।])\s+/)) {
    let rest = sentence.trim();
    while (rest.length > 180) {
      let cut = rest.lastIndexOf(' ', 180);
      if (cut < 60) cut = 180;
      pieces.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) pieces.push(rest);
  }
  if (!pieces.length) throw new Error('google-tts: empty text');
  const out: Buffer[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const q = encodeURIComponent(pieces[i]);
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang}&ttsspeed=1&total=${pieces.length}&idx=${i}&textlen=${pieces[i].length}&q=${q}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36',
        Referer: 'https://translate.google.com/',
      },
    });
    if (!res.ok) throw new Error(`Google TTS ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 512) throw new Error('Google TTS returned empty audio');
    out.push(buf);
  }
  return Buffer.concat(out);
}

/** Decode ANY audio buffer (wav/mp3/…) to 24 kHz mono s16le PCM. */
async function audioToPcm24k(buf: Buffer): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'a2p-'));
  try {
    const inp = path.join(dir, 'in.bin');
    const outPcm = path.join(dir, 'out.pcm');
    await fs.writeFile(inp, buf);
    const res = await runFfmpeg(['-y', '-i', inp, '-f', 's16le', '-ar', '24000', '-ac', '1', outPcm]);
    if (res.code !== 0) throw new Error(`audio decode failed (${res.code})`);
    return await fs.readFile(outPcm);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Decode an mp3 buffer to 24 kHz mono s16le PCM (for segmented stitching). */
async function mp3ToPcm(mp3: Buffer): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mia-dec-'));
  const inMp3 = path.join(dir, 'in.mp3');
  const outPcm = path.join(dir, 'out.pcm');
  await fs.writeFile(inMp3, mp3);
  try {
    const res = await runFfmpeg(['-y', '-i', inMp3, '-f', 's16le', '-ar', '24000', '-ac', '1', outPcm]);
    if (res.code !== 0) throw new Error(`mp3 decode failed (${res.code})`);
    return await fs.readFile(outPcm);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Google Translate TTS for one segment → raw PCM (goes through the breath
 *  gap stitching + studio polish like every other engine). */
async function googleTranslatePcm(text: string, lang: 'hi' | 'en'): Promise<Buffer> {
  return mp3ToPcm(await googleTranslateMp3(text, lang));
}

// ── Prosody: sentence-wise synthesis with natural breaths ──────────────────

export function splitSentences(script: string): string[] {
  return script
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Task-37 — PROSODY ENGINE ("Humare voice ko unke jesa hi ekdum realistic aur
 * badhiya banao jese unhonne banaya hai"). ElevenLabs' realism = neural prosody,
 * real breaths, pitch contours, dynamic emphasis — so we BUILD all of that
 * into OUR OWN voice layer, sentence by sentence:
 *   1. real INHALE breaths between sentences (shaped noise, not dead silence)
 *   2. per-sentence pitch contour (questions rise, punches lift, gentle arc)
 *   3. dynamic emphasis (exclamations +1.2 dB, questions +0.5 dB)
 *   4. natural rhythm — never two gaps or sentences alike
 */

/** A real human INHALE — band-limited shaped noise (~-27 dB) with a natural
 *  fast-rise/slow-decay envelope. Dead silence between sentences is one of
 *  the biggest tells of a synthetic voice; real people BREATHE. */
function breathPcm(ms: number): Buffer {
  const n = Math.max(1, Math.round(24000 * (ms / 1000)));
  const out = Buffer.alloc(n * 2);
  let seed = ((ms * 2654435761) >>> 0) || 12345;
  let lp = 0;
  let lp2 = 0;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const white = (seed / 0xffffffff) * 2 - 1;
    lp = lp * 0.82 + white * 0.18; // low-pass -> breathy, not hiss
    lp2 = lp2 * 0.9 + white * 0.1; // keep some air in it
    const t = i / n;
    const env = Math.min(1, t / 0.22) * Math.pow(1 - t, 1.25); // inhale shape
    const s = (lp2 * 0.7 + lp * 0.3) * env * 0.05;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), i * 2);
  }
  return out;
}

/** Per-sentence prosody plan — deterministic micro-variation so no two
 *  sentences sound identical, questions rise, punch lines lift, and the whole
 *  script has a gentle natural arc (higher at the start, settled at the end). */
function prosodyFor(sentence: string, i: number, total: number): { pitch: number; gain: number } {
  const s = sentence.trim();
  // Task-38 "SURILI" tuning (owner: "Ladki ki surili awaaz honi chahiye"):
  // a bright base lift (+2.5% — younger, sweeter timbre), WIDER melodic
  // variation (±2.1%) so the melody of the voice is actually heard, a gentler
  // overall arc, livelier questions and brighter punch lines.
  const micro = 1.025 + (((i * 37) % 7) - 3) * 0.007; // never two sentences alike — melodic, not flat
  const arc = 1 - 0.004 * (i / Math.max(1, total - 1)); // gentle descent like real speech
  if (/\?\s*$/.test(s)) return { pitch: micro * arc + 0.045, gain: 1.07 }; // question — clear sweet rise
  if (/!\s*$/.test(s)) return { pitch: micro * arc + 0.028, gain: 1.14 }; // punch line — bright energy
  return { pitch: micro * arc, gain: 1.02 }; // statement — warm, natural settle
}

/** Apply a sentence's prosody: pitch WITHOUT tempo change (asetrate+atempo),
 *  dynamic gain, and a soft fade-in so seams never click. */
async function prosodyShapeSentence(pcm: Buffer, pitch: number, gain: number): Promise<Buffer> {
  if (Math.abs(pitch - 1) < 0.002 && Math.abs(gain - 1) < 0.01) return pcm;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pros-'));
  try {
    const inp = path.join(dir, 'in.pcm');
    const outp = path.join(dir, 'out.pcm');
    await fs.writeFile(inp, pcm);
    const af = `asetrate=${Math.round(24000 * pitch)},atempo=${(1 / pitch).toFixed(4)},aresample=24000,volume=${gain.toFixed(3)},afade=t=in:st=0:d=0.03`;
    const res = await runFfmpeg(['-y', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', inp, '-af', af, '-f', 's16le', '-ar', '24000', '-ac', '1', outp]);
    if (res.code !== 0) return pcm; // never fail the voice for a prosody nicety
    const shaped = await fs.readFile(outp);
    return shaped.length > 512 ? shaped : pcm;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function synthPcmSegmented(
  text: string,
  engine: (segment: string, index: number) => Promise<Buffer>,
): Promise<Buffer> {
  const sentences = splitSentences(text);
  const parts: Buffer[] = [];
  // Task-39 (owner: "Saans lene ke liye rukta hai toh sound aata hai. Sound
  // na aaye esa karo") — pauses between sentences are SILENT again (varied
  // natural rhythm, zero audible breath noise). Every sentence still gets its
  // own prosody (pitch + emphasis).
  for (let i = 0; i < sentences.length; i++) {
    const seg = await engine(sentences[i], i);
    if (!seg || seg.length < 512) throw new Error(`segment ${i + 1} produced no audio`);
    const p = prosodyFor(sentences[i], i, sentences.length);
    parts.push(await prosodyShapeSentence(seg, p.pitch, p.gain));
    if (i < sentences.length - 1) {
      const gapMs = 170 + ((i * 97) % 130); // 170-300 ms — natural varied rhythm, SILENT
      parts.push(Buffer.alloc(Math.round(24000 * 2 * (gapMs / 1000))));
    }
  }
  return Buffer.concat(parts);
}

/** Compressed (mp3) engines: one call for the whole script — mp3 frames
 *  cannot be padded with raw silence between segments. */
async function synthWhole(
  text: string,
  engine: (script: string) => Promise<Buffer>,
): Promise<Buffer> {
  const audio = await engine(text);
  if (!audio || audio.length < 2048) throw new Error('engine produced no audio');
  return audio;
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
        'highpass=f=70',                      // kill rumble
        'bass=g=1.9:f=120:width_type=q',      // warmth
        'treble=g=1.6:f=3400:width_type=q',   // Task-38: brighter air — surili (sweet & clear), never harsh
        'acompressor=threshold=-18dB:ratio=2.5:attack=12:release=160:makeup=2',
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
export async function synthesizeVoicePack(script: string, opts: { only?: string; language?: 'en' | 'hi'; voiceOverride?: string } = {}): Promise<VoicePackOutput> {
  const text = script.trim();
  if (!text) throw new Error('empty voiceover script');
  shieldProcess();
  const causes: string[] = [];
  // When the MIA neural core is quota-dead for today, EVERY later Gemini call
  // in this run is skipped — one call per pack, never burn the daily bucket.
  let geminiQuotaDead = false;

  // 0-MIA) MIA VOICE ENGINE v3 — the INDIAN LADKI voice (Task-39). The owner
  //    heard our Kokoro core and was exact: "Energy hai hi nahi… saans ki
  //    awaaz na aaye… videshi hindi bol raha hai… hindi perfectly Indian jesa
  //    bole, English word ekdum badhiya". Kokoro is an ENGLISH-G2P engine — it
  //    physically cannot pronounce Hindi natively. So OUR engine's leading
  //    core is the one neural voice that truly OWNS Indian Hindi: Gemini TTS
  //    (the owner's OWN key, pasted in the Providers page), steered by OUR
  //    Hinglish style directive (native Indian Hindi + perfect English,
  //    bright energetic young woman) and finished by OUR studio chain. The
  //    Kokoro af_mia core stays as the OFFLINE fallback below.
  if (!opts.only || opts.only === 'mia') {
    if (await geminiKey()) {
      try {
        const voice = opts.voiceOverride || process.env.MIA_GEMINI_VOICE || 'Zephyr';
        const pcm = await withDeadline(geminiTtsPcm(text, voice, HINGLISH_STYLE), 90000, 'mia-gemini-core');
        return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'MIA v3 (Indian ladki — energetic Hinglish)', voice, causes };
      } catch (err) {
        const msg = (err as Error)?.message ?? String(err);
        causes.push(`mia-gemini-core: ${msg}`);
        if (/quota|limit exceeded/i.test(msg)) geminiQuotaDead = true;
      }
    }
  }

  // 0) MIA LOCAL CORE — OUR OWN voice, BUILT (Task-37). The owner was clear:
  //    "Mene voice use karane nahi bola. Humare voice ko unke jesa hi ekdum
  //    realistic aur badhiya banao jese unhonne banaya hai. Use karna aur
  //    banana. Dono me bohot farak hai." — so the DAILY voice is OUR engine
  //    (Kokoro-82M neural core + our own PROSODY ENGINE: real inhale breaths,
  //    per-sentence pitch contours, dynamic emphasis, natural rhythm) — this
  //    is us BUILDING a realistic human voice, not renting someone else's.
  //    The network voices below are EMERGENCY fallbacks only — used solely
  //    when our own engine cannot synthesize at all.
  if (!opts.only || opts.only === 'local') {
    try {
      const speeds = [1.02, 1.0, 1.01, 0.99, 1.0];
      const pcm = await withDeadline(
        synthPcmSegmented(text, (seg, i) => synthesizeLocalPcm(seg, speeds[i % speeds.length], opts.voiceOverride).then((o) => o.pcm)),
        180000,
        'mia-local-core',
      );
      return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'local-core (MIA surili voice — prosody v2)', voice: opts.voiceOverride || MIA_LOCAL.voice, causes };
    } catch (err) {
      const msg = `local-core: ${(err as Error)?.message ?? err}`;
      if (opts.only === 'local') throw new Error(msg);
      causes.push(msg);
    }
  }

  // 0-ELEVEN) EMERGENCY fallback — ElevenLabs — the owner's explicit pick ("Eleven lab jesa
  //    human"). Premium human voice; the key is pasted in the Providers page.
  //    Section rhythm + pacing shaping still apply on top.
  if (!opts.only || opts.only === 'eleven') {
    if (await elevenKey()) {
      try {
        // ONE whole-text call — the owner flagged ElevenLabs' monthly LIMIT,
        // so we never burn credits sentence-by-sentence; ElevenLabs' own
        // sentence prosody is more human than stitched segments anyway.
        const pcm = await withDeadline(elevenTtsPcm(text), 120000, 'elevenlabs');
        return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'elevenlabs (emergency fallback)', voice: 'ElevenLabs', causes };
      } catch (err) {
        causes.push(`elevenlabs: ${(err as Error)?.message ?? err}`);
      }
    }
  }

  // 0-GEMINI) When a free Gemini API key exists, Gemini TTS LEADS in every
  //    language — its human tone (pauses, breaths, expression) is the quality
  //    bar the owner named ("Gemini AI jesa… 99% human"). The style directive
  //    below steers it to warm conversation. Free tier, key from
  //    aistudio.google.com.
  if (!geminiQuotaDead && (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || (await geminiKey()))) {
    if (!opts.only || opts.only === 'gemini') {
      try {
        // One whole-text call — quota-friendly + Gemini's native sentence
        // prosody (owner: ElevenLabs has a limit, so every human engine call
        // counts).
        const pcm = await withDeadline(geminiTtsPcm(text), 60000, 'gemini-tts');
        return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'gemini-tts (emergency fallback)', voice: VOICE_PACK.geminiVoice, causes };
      } catch (err) {
        causes.push(`gemini: ${(err as Error)?.message ?? err}`);
      }
    }
  }

  // 0-SPEECHIFY) Speechify — the owner's second premium key ("SPEECHIFY_API_KEY
  //    bhi lagana chahta hu"). When ElevenLabs' limit dies AND Gemini's quota
  //    is out, the voice STILL stays human — Simba multilingual speaks Hinglish.
  if (!opts.only || opts.only === 'speechify') {
    if (await speechifyKey()) {
      try {
        const pcm = await withDeadline(speechifyTtsPcm(text), 120000, 'speechify');
        return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'speechify (emergency fallback)', voice: 'Speechify', causes };
      } catch (err) {
        causes.push(`speechify: ${(err as Error)?.message ?? err}`);
      }
    }
  }

  // 0-HI) HINDI — real Hindi diction first. The local core phonemizes Hindi
  //    with English G2P ("British accent jesa" — owner), so Hindi text gets
  //    native Hindi human voices first: hi-IN-SwaraNeural (Edge neural), then
  //    Google Translate TTS Hindi (the gTTS engine — natural Hindi female,
  //    keyless). The local core stays as the LAST resort only.
  if (opts.language === 'hi') {
    const rates = ['+2%', '+0%', '+1%', '+0%', '-1%'];
    if (!opts.only || opts.only === 'edge') {
      try {
        const pcm = await withDeadline(
          synthPcmSegmented(text, (seg, i) => edgeTtsPcm(seg, 'hi-IN-SwaraNeural', rates[i % rates.length])),
          40000,
          'edge-hindi',
        );
        return {
          audio: await polishPcmToMp3(pcm),
          ext: 'mp3',
          engine: 'edge-hindi (human neural)',
          voice: 'hi-IN-SwaraNeural',
          causes,
        };
      } catch (err) {
        causes.push(`edge-hindi: ${(err as Error)?.message ?? err}`);
      }
    }
    if (!opts.only || opts.only === 'google') {
      try {
        const pcm = await withDeadline(
          synthPcmSegmented(text, (seg) => googleTranslatePcm(seg, 'hi')),
          45000,
          'google-hindi',
        );
        return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'google-hindi (human)', voice: 'Google hi-IN', causes };
      } catch (err) {
        causes.push(`google-hindi: ${(err as Error)?.message ?? err}`);
      }
    }
    // fall through — the chain below runs as the LAST resort (local core etc.)
  }


  // 1) Gemini TTS — the premium engine when the key exists. ONE whole-text call
  //    (sentence-wise calls burned the whole 10/day bucket in a single run —
  //    the owner's daily voice must never pay that price) and skipped entirely
  //    when the MIA core already reported the quota dead today.
  if (!geminiQuotaDead && (!opts.only || opts.only === 'gemini')) {
    if (await geminiKey()) {
      try {
        const pcm = await withDeadline(geminiTtsPcm(text), 60000, 'gemini-tts');
        return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'gemini-tts', voice: VOICE_PACK.geminiVoice, causes };
      } catch (err) {
        causes.push(`gemini: ${(err as Error)?.message ?? err}`);
      }
    }
  }

  // 2) Google Translate TTS (gTTS) — natural Google voices, keyless, with the
  //    same breath-gap stitching + studio polish.
  if (!opts.only || opts.only === 'google') {
    try {
      const pcm = await withDeadline(
        synthPcmSegmented(text, (seg) => googleTranslatePcm(seg, 'en')),
        45000,
        'google-en',
      );
      return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'google-en (human)', voice: 'Google en', causes };
    } catch (err) {
      causes.push(`google-en: ${(err as Error)?.message ?? err}`);
    }
  }

  // 3) StreamElements Polly (Raveena, en-IN female) — plain HTTPS, the
  //    dependable floor that works from every network. Real female speech
  //    (never a local synth), run through the same studio polish. Leads the
  //    keyless engines because Edge's WebSocket is unreliable from serverless.
  if (!opts.only || opts.only === 'polly') {
    try {
      const mp3 = await withDeadline(synthWhole(text, (script) => streamelementsMp3(script)), 30000, 'streamelements');
      return { audio: await polishMp3ToMp3(mp3), ext: 'mp3', engine: 'streamelements-polly', voice: VOICE_PACK.streamelementsVoice, causes };
    } catch (err) {
      const msg = `polly: ${(err as Error)?.message ?? err}`;
      if (opts.only === 'polly') throw new Error(msg);
      causes.push(msg);
    }
  }

  // 3) Edge neural — female voices only, in order. Tiny per-sentence rate
  //    variation (±2%) for natural prosody; no male fallback ever. Raw PCM
  //    feeds the polish chain best; high-bitrate mp3 is the second try.
  if (!opts.only || opts.only === 'edge') {
    let lastErr: Error | null = null;
    for (const voice of VOICE_PACK.edgeVoices) {
      const rates = ['+2%', '+0%', '+1%', '+0%', '-1%'];
      try {
        const pcm = await withDeadline(
          synthPcmSegmented(text, (seg, i) => edgeTtsPcm(seg, voice, rates[i % rates.length])),
          40000,
          `edge-pcm ${voice}`,
        );
        return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'edge-neural-pcm', voice, causes };
      } catch (err) {
        lastErr = err as Error;
      }
      try {
        const mp3 = await withDeadline(
          synthWhole(text, (script) => edgeTtsPcm(script, voice, '+0%', 'audio-24khz-96kbitrate-mono-mp3')),
          25000,
          `edge-mp3 ${voice}`,
        );
        return { audio: await polishMp3ToMp3(mp3), ext: 'mp3', engine: 'edge-neural-mp3', voice, causes };
      } catch (err) {
        lastErr = err as Error;
      }
    }
    if (lastErr) {
      const msg = `edge: ${lastErr.message}`;
      if (opts.only === 'edge') throw new Error(msg);
      causes.push(msg);
    }
  }

  if (opts.only) {
    throw new Error(`engine '${opts.only}' unavailable — ${causes.join(' | ') || 'key not configured (paste it in the Providers page)'}`);
  }
  throw new Error(`all voice engines failed — ${causes.join(' | ')}`);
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
  const base = localEngineStatus();
  return { identity: VOICE_PACK, engine: hasGemini ? `${base} + Gemini backup` : `${base} (network engines as backup)` };
}
