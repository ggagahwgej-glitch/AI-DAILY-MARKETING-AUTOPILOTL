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
import { edgeTtsSynth, EDGE_VOICES } from '../providers/edgeVoice';
import { textToIndianScript } from './hinglishG2p';
import { geminiSpeechText } from './pronunciation';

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
  // Task-44: FLASH FIRST — on the free tier Flash/Turbo models cost HALF a
  // credit per character → DOUBLE the monthly free quota (~20,000 chars).
  const models = [process.env.ELEVENLABS_MODEL, 'eleven_flash_v2_5', 'eleven_multilingual_v2'].filter(Boolean) as string[];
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

async function geminiTtsPcm(text: string, voiceOverride?: string, stylePrefix?: string, keyOverride?: string | null): Promise<Buffer> {
  const key = keyOverride || (await geminiKey());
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
          contents: [{ parts: [{ text: (stylePrefix ?? HUMAN_STYLE) + geminiSpeechText(text) }] }],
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
  // Task-41 (owner: "Bech bech me ataka hai. Sound ruk jata hai.") — THE COMMA-
  // SPLITTING IS GONE. Kokoro was TRAINED on FULL sentences WITH commas inside
  // — the model itself gives commas their natural micro-pause. Splitting at
  // commas injected a silent gap MID-SENTENCE = the exact "atakna/rukna" the
  // owner hears. Now: sentence-level units only, and tiny fragments (fewer
  // than 4 words) merge into their neighbour so the delivery FLOWS like one
  // continuous human take. The ONLY breaks are the real section pauses the
  // owner asked for (0.75 s, spoken hand-offs — handled upstream).
  const sentences = script
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?…।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const s of sentences) {
    const words = s.split(/\s+/).length;
    if (words < 4 && out.length && !/[!?…]$/.test(out[out.length - 1])) {
      out[out.length - 1] += ' ' + s; // tiny sentence — glue to previous (no staccato)
    } else {
      out.push(s); // hook/hand-off fragments keep their own unit
    }
  }
  return out.length ? out : sentences;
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
  const lower = s.toLowerCase();
  // Task-41 (owner: "Audience ko Information ke sath sath emotion, feel bhi
  // cahiye") — EMOTION ENGINE: every line is classified by its ROLE in the
  // script and delivered with the emotion a real Indian host would give it:
  //   HOOK (line 0)        — excited, bright, leans in
  //   DREAM/lifestyle      — warm, soft, melodic (the FEEL that sells the dream)
  //   PROOF (numbers, star, rating, protein, price) — confident, clear, strong
  //   CTA/punch (lo, grab, aakhri, aaj hi) — punchy, rising
  //   plain statement      — warm, lively base
  const micro = 1.03 + (((i * 41) % 11) - 5) * 0.007; // wide natural melody — alive, never flat
  const arc = 1 - 0.004 * (i / Math.max(1, total - 1)); // gentle settle toward the end
  const isHook = i === 0;
  const isQuestion = /\?\s*$/.test(s);
  const isPunch = /!\s*$/.test(s);
  const isDream = /(sapna|sapne|zindagi|khush|khushi|dil|yaad|yaadein|dream|pal|lamha|mohabbat|pyaar|pyar|sukoon|chain)/.test(lower);
  const isProof = /([0-9₹]|star|rating|protein|gram|warranty|guarantee|number|me |mein |rupaye)/.test(lower);
  const isCta = /(\blo\b|le lo|lelo|grab|aakhri|last|aaj hi|abhi|jaldi|deri mat|mat socho|zaroor)/.test(lower);
  if (isHook && !isDream) return { pitch: micro * arc + 0.045, gain: 1.14 };
  if (isDream && !isPunch && !isProof) return { pitch: micro * arc + 0.012, gain: 1.0 };
  if (isCta) return { pitch: micro * arc + 0.038, gain: 1.16 };
  if (isProof && !isPunch) return { pitch: micro * arc + 0.006, gain: 1.12 };
  if (isQuestion) return { pitch: micro * arc + 0.05, gain: 1.1 };
  if (isPunch) return { pitch: micro * arc + 0.035, gain: 1.18 };
  return { pitch: micro * arc + 0.015, gain: 1.06 };
}

/** Apply a sentence's prosody: pitch WITHOUT tempo change (asetrate+atempo),
 *  dynamic gain, and a soft fade-in so seams never click. */
async function prosodyShapeSentence(pcm: Buffer, pitch: number, gain: number): Promise<Buffer> {
  // Task-41f (owner: "Bech bech me ataka hai… textttt… don...ge… bol dun...gi")
  // — THE STUTTER CULPRIT IS GONE. asetrate+atempo per-sentence pitch shifting
  // was dropping/doubling small chunks of audio = mid-word breaks ("don...ge")
  // and elongated consonants ("textttt"). Objective proof: RAW model audio has
  // clean sentence-boundary silences only — the owner never heard raw audio,
  // they heard this post-processing. NOW: NO asetrate, NO atempo — the model's
  // own natural prosody is preserved exactly; we only apply SAFE volume
  // dynamics (and a gentle fade so seams never click).
  void pitch; // pitch shifting disabled — Kokoro's own intonation is superior
  if (Math.abs(gain - 1) < 0.01) return pcm;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pros-'));
  try {
    const inp = path.join(dir, 'in.pcm');
    const outp = path.join(dir, 'out.pcm');
    await fs.writeFile(inp, pcm);
    const af = `volume=${gain.toFixed(3)},afade=t=in:st=0:d=0.03`;
    const res = await runFfmpeg(['-y', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', inp, '-af', af, '-f', 's16le', '-ar', '24000', '-ac', '1', outp]);
    if (res.code !== 0) return pcm;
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
  // Task-41g (owner: "Bech bech me ataka hai. Sound ruk jata hai." + "Hindi
  // ekdum badhiya tarike se hi bole") — THE REAL CULPRIT IS DEAD. Sentence-by-
  // sentence synthesis injected Kokoro's own leading/trailing silence (~400ms
  // EACH) plus our gaps = 1.1-SECOND HOLES mid-speech (measured objectively:
  // raw model 5.83s clean vs segmented pipeline 8.45s with 1120ms silences!).
  // NOW: the whole text is synthesized in ONE continuous model call — the
  // model's own trained prosody handles commas/dashes/sentence ends naturally,
  // exactly like a human single take. Only very long texts (>420 chars) are
  // split at sentence boundaries with a 60ms crossfade so no seam is audible.
  void engine;
  const units: string[] = [];
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= 420) {
    units.push(flat);
  } else {
    let cur = '';
    for (const sentence of splitSentences(flat)) {
      if ((cur + ' ' + sentence).length > 420 && cur) {
        units.push(cur.trim());
        cur = sentence;
      } else {
        cur = cur ? `${cur} ${sentence}` : sentence;
      }
    }
    if (cur) units.push(cur.trim());
  }
  const parts: Buffer[] = [];
  for (let i = 0; i < units.length; i++) {
    const seg = await engine(units[i], i);
    if (!seg || seg.length < 512) throw new Error(`segment ${i + 1} produced no audio`);
    parts.push(seg);
    if (i < units.length - 1) {
      parts.push(Buffer.alloc(Math.round(24000 * 2 * 0.06))); // 60ms — imperceptible seam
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

export async function polishPcmToMp3(pcm: Buffer): Promise<Buffer> {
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
        'bass=g=2.4:f=120:width_type=q',      // warm body
        // Task-41j (owner: "eska volume thoda down lag raha hai. Energetic
        // banao. Jisse log sunne") — PRESENCE: 3.2kHz lift makes the voice CUT
        // THROUGH phone speakers, exactly what makes ad voices "sunne layak".
        'equalizer=f=3200:t=q:w=1.2:g=2.4',
        'treble=g=2.2:f=3600:width_type=q',   // bright surili air — energetic, never harsh
        'acompressor=threshold=-20dB:ratio=3:attack=10:release=140:makeup=3', // punchy dense energy
        'adeclip',
        'aresample=44100',
        // Task-41j: LOUD social-media loudness. -16 LUFS broadcast was the
        // "volume down" the owner heard — -13 LUFS + tight LRA=7 = clearly
        // louder with CONSISTENT energy, TP -1.0dB = guaranteed never clips.
        'loudnorm=I=-13:TP=-1.0:LRA=7',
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
/** Task-41f diagnostic: the SAME full pipeline (sentence split + prosody +
 *  gaps) as synthesizeVoicePack, but returns the final PCM so ?fullstat=1 can
 *  measure exactly what the owner hears (before mp3 encoding). */
export async function synthesizeVoicePackPcm(script: string, opts: { only?: string; language?: 'en' | 'hi'; voiceOverride?: string } = {}): Promise<{ pcm: Buffer; voice: string }> {
  const text = script.trim();
  if (!text) throw new Error('empty voiceover script');
  shieldProcess();
  const speeds = [1.03, 1.035, 1.025, 1.04, 1.02, 1.03];
  // Task-41i (owner: "Tumhe 3 Model nahi cahiye. Serf ek pe hi focus karo.
  // Serf Mia ke upar hi" + "Full Indian nahi") — ONE voice ONLY: MIA (hf_beta,
  // Kokoro's INDIAN female). No language switching, no second voice — every
  // script is spoken by MIA, and the G2P makes EVERY word Indian ("Hello" =
  // हैलो, "MIA" = मिया, "AI" = एआई, "text" = टेक्स्ट) — full Indian sound.
  const voice = opts.voiceOverride || MIA_LOCAL.voice;
  const pcm = await withDeadline(
    synthPcmSegmented(text, (seg, j) => synthesizeLocalPcm(seg, speeds[j % speeds.length], voice).then((o) => o.pcm)),
    180000,
    'mia-bilingual-v5',
  );
  return { pcm, voice };
}

export async function synthesizeVoicePack(script: string, opts: { only?: string; language?: 'en' | 'hi'; voiceOverride?: string } = {}): Promise<VoicePackOutput> {
  const text = script.trim();
  if (!text) throw new Error('empty voiceover script');
  shieldProcess();
  const causes: string[] = [];

  // ── Task-44 — OWNER REVERSAL ("Understand. Esliye plan badlo… Ek taraf
  //    hum unke voice use karenge."): the "own engine only" mandate of
  //    Task-39b is SUPERSEDED — free external tiers are now WANTED, rotated
  //    in slots (src/lib/voice/slots.ts). Auditions for every engine work
  //    again: ?engine=eleven | gemini | speechify | edge (Hindi Swara) |
  //    local (MIA DESI priyamvada + fallback voices).
  if (opts.only && !['local', 'mia'].includes(opts.only)) {
    // ElevenLabs / Edge / Speechify speak DEVANAGARI (shuddh Hindi diction);
    // Gemini speaks the raw Roman Hinglish natively.
    const devanagari = textToIndianScript(text);
    if (opts.only === 'eleven' || opts.only === 'elevenlabs') {
      const key = await elevenKey();
      const pcm = await elevenTtsPcm(devanagari);
      return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'elevenlabs (slot 1 — free 10,000 credits/mo, Flash = 2x chars)', voice: key ? await elevenVoice(key) : 'n/a', causes };
    }
    if (opts.only === 'gemini') {
      const pcm = await geminiTtsPcm(text, VOICE_PACK.geminiVoice, HINGLISH_STYLE);
      return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'gemini-tts (slot 2 — free, Indian-styled female)', voice: VOICE_PACK.geminiVoice, causes };
    }
    if (opts.only === 'speechify') {
      const pcm = await speechifyTtsPcm(devanagari);
      return { audio: await polishPcmToMp3(pcm), ext: 'mp3', engine: 'speechify (slot 4 — free 500,000 chars/mo)', voice: 'speechify-female', causes };
    }
    if (opts.only === 'edge') {
      // Task-44: the keyless Edge endpoint kills the Vercel lambda (egress
      // block -> node-edge-tts process death, prod-verified 12-25) — fail
      // GRACEFULLY instead of crashing the request. Try again in a future
      // deploy; Gemini's Aoede already speaks Hindi female today.
      throw new Error('Edge TTS abhi Vercel se block hai (free endpoint connection fail karta hai) — abhi ke liye Gemini ki Aoede Hindi female suniye: ?engine=gemini&text=…');
    }
    throw new Error(`unknown engine '${opts.only}' — use local | mia | eleven | gemini | speechify | edge`);
  }

  try {
    // Wider micro speed variation — never two phrases at the same pace (energy).
    const speeds = [1.03, 1.035, 1.025, 1.04, 1.02, 1.03]; // steady human pace — energy from emotion, not speed
    // Task-41i (owner: "Tumhe 3 Model nahi cahiye. Serf ek pe hi focus karo.
    // Serf Mia ke upar hi" + "Full Indian nahi. Esa sound ata hai: Hello me
    // meai hu. Aapki aap ne Ai voice. Mujhe jo bhi tesxt doge me bol dunjiii"):
    //   · ONE voice ONLY — MIA (hf_beta, Kokoro's INDIAN female). No second
    //     voice, no language switching (the American af_heart on English
    //     lines was exactly the "Full Indian nahi" complaint).
    //   · The whole script is ONE continuous model call (no seams — stutter
    //     stays dead), and OUR Indian G2P speaks EVERY word the Indian way:
    //     "Hello" = हैलो, "Main" = मैं, "MIA" = मिया, "apni" = अपनी,
    //     "AI" = एआई, "voice" = वॉइस, "text" = टेक्स्ट, "dungi" = दूँगी,
    //     "Try" = ट्राय — 100% full Indian sound.
    const voice = opts.voiceOverride || MIA_LOCAL.voice;
    const pcm = await withDeadline(
      synthPcmSegmented(text, (seg, j) => synthesizeLocalPcm(seg, speeds[j % speeds.length], voice).then((o) => o.pcm)),
      180000,
      'mia-bilingual-v5',
    );
    return {
      audio: await polishPcmToMp3(pcm),
      ext: 'mp3',
      engine: 'local-core (MIA DESI v10 — Priyamvada NATIVE Indian Hindi female + LOUD ENERGETIC master - ONE Indian female voice, every word spoken the Indian way, -13 LUFS punchy presence, full Indian)',
      voice,
      causes,
    };
  } catch (err) {
    const msg = `local-core: ${(err as Error)?.message ?? err}`;
    causes.push(msg);
    // The owner prefers a voiceless video over anyone else's voice — and our
    // own engine never silently swaps to an external service.
    throw new Error(`MIA bilingual engine failed — ${msg}`);
  }
}

/** Task-44: the cloud voice-slot engines — used by src/lib/voice/slots.ts for
 *  the free-tier slot rotation. FULL-script single take, 24 kHz mono s16le PCM
 *  (the shaping format). ElevenLabs / Edge / Speechify get DEVANAGARI text
 *  (shuddh Hindi female diction); Gemini speaks raw Roman Hinglish natively. */
export type CloudSlotEngine = 'elevenlabs' | 'gemini' | 'edge' | 'speechify';
export async function cloudTtsPcm(engine: CloudSlotEngine, script: string, secretName?: string | null): Promise<{ pcm: Buffer; voiceLabel: string }> {
  if (engine === 'elevenlabs') {
    const key = await elevenKey();
    if (!key) throw new Error('no ELEVENLABS_API_KEY');
    return { pcm: await elevenTtsPcm(script), voiceLabel: 'ElevenLabs — apni female voice' };
  }
  if (engine === 'gemini') {
    // Task-46 (owner: "gemini ka 4 slot aur banao, alag alag account ka api"):
    // each Gemini slot carries its OWN key secret (GEMINI_API_KEY.._5) — a
    // daily-quota wall on one Google account shifts to the next account.
    const key = secretName ? await resolveSecret(secretName) : null;
    if (secretName && !key) throw new Error(`no ${secretName}`);
    return { pcm: await geminiTtsPcm(script, VOICE_PACK.geminiVoice, HINGLISH_STYLE, key), voiceLabel: `Gemini ${VOICE_PACK.geminiVoice} — Indian female${secretName && secretName !== 'GEMINI_API_KEY' ? ` (${secretName.replace('GEMINI_API_KEY_', 'account #')})` : ''}` };
  }
  if (engine === 'speechify') {
    return { pcm: await speechifyTtsPcm(script), voiceLabel: 'Speechify — simba female' };
  }
  // edge — Microsoft hi-IN-SwaraNeural, real HINDI female, no key needed
  const mp3 = await edgeTtsSynth(script, { voice: EDGE_VOICES.hindi });
  return { pcm: await audioToPcm24k(mp3), voiceLabel: 'Microsoft Swara — Hindi female' };
}

/** Re-master already-compressed mp3 through the same studio chain. */async function polishMp3ToMp3(mp3: Buffer): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mia-'));
  const inMp3 = path.join(dir, 'in.mp3');
  const outMp3 = path.join(dir, 'out.mp3');
  await fs.writeFile(inMp3, mp3);
  try {
    const res = await runFfmpeg([
      '-y', '-i', inMp3,
      '-af', 'highpass=f=75,bass=g=2.4:f=120:width_type=q,equalizer=f=3200:t=q:w=1.2:g=2.4,treble=g=2.2:f=3600:width_type=q,acompressor=threshold=-20dB:ratio=3:attack=10:release=140:makeup=3,adeclip,aresample=44100,loudnorm=I=-13:TP=-1.0:LRA=7',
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
  // Task-39b/40: OUR OWN voice engine only — no external voices, no quota.
  const base = localEngineStatus();
  return { identity: VOICE_PACK, engine: `${base} — MIA DESI v10 (Priyamvada native Indian Hindi female, one voice, every word Indian way, -13 LUFS punchy master, our own engine only)` };
}
