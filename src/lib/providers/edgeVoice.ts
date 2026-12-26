/**
 * Microsoft Edge Neural TTS — 100% free, no API key, no login.
 * Uses the same keyless endpoint the Edge browser's "Read aloud" uses, via
 * `node-edge-tts`. Indian neural voices by default (the store's audience is
 * India); Hindi text uses the real Hindi female voice (hi-IN-SwaraNeural) —
 * the owner: "Hindi bohot weak… British accent jesa lag raha hai".
 *
 * FEMALE VOICES ONLY — male voices are BANNED (owner: "Robot jesa bilkul nahi",
 * "Female ka bas"). Never add a male voice here.
 *
 * NOTE: this is a network service at runtime. Every caller must treat
 * failure as non-fatal (the pipeline falls back through the other engines).
 *
 * The service rotates its anti-abuse tokens (Sec-MS-GEC) and rejects stale
 * Chromium version strings with WS close 1007. We try a small candidate matrix
 * and remember the first that streams — same fix the Python edge-tts community
 * applies on each rotation.
 */

import { EdgeTTS } from 'node-edge-tts';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const drm = require('node-edge-tts/dist/drm.js') as {
  TRUSTED_CLIENT_TOKEN: string;
  SEC_MS_GEC_VERSION: string;
  SEC_MS_GEC_VERSION_V2: string;
  CHROMIUM_FULL_VERSION: string;
  generateSecMsGecToken: () => string;
  generateSecMsGecToken_V2: () => string;
};

export const EDGE_VOICES = {
  female: 'en-IN-NeerjaNeural', // Indian English female
  hindi: 'hi-IN-SwaraNeural', // HINDI female — real Hindi diction
  swara: 'en-IN-SwaraNeural', // Indian English female (same persona)
  jenny: 'en-US-JennyNeural', // US English female
} as const;

/** The only voices allowed to render. Everything else falls back to `female`. */
const ALLOWED = new Set<string>(Object.values(EDGE_VOICES));

const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

// ── Token/version candidates ────────────────────────────────────────────────
interface Candidate {
  chromium: string;
  useV2: boolean;
}
const CANDIDATES: Candidate[] = [
  { chromium: '157.0.6100.2', useV2: true },
  { chromium: '156.0.5938.0', useV2: true },
  { chromium: '143.0.3650.75', useV2: true },
  { chromium: '157.0.6100.2', useV2: false },
  { chromium: '143.0.3650.75', useV2: false },
];
/** The candidate that worked most recently (module-level per lambda). */
let winner: Candidate | null = null;

function applyCandidate(c: Candidate): void {
  drm.CHROMIUM_FULL_VERSION = c.chromium;
  drm.SEC_MS_GEC_VERSION = `1-${c.chromium}`;
  drm.SEC_MS_GEC_VERSION_V2 = `2-${c.chromium}`;
  // Route the URL's token call to the chosen generator.
  drm.generateSecMsGecToken_V2 = c.useV2 ? drm.generateSecMsGecToken_V2 : drm.generateSecMsGecToken;
}

async function synthOnce(text: string, voice: string, rate: string, outputFormat: string): Promise<Buffer> {
  const lang = `${voice.split('-').slice(0, 2).join('-')}`;
  const tts = new EdgeTTS({
    voice,
    lang,
    outputFormat,
    rate,
    timeout: 25000,
  });
  const chunks: Buffer[] = [];
  for await (const part of tts.streamAudio(text)) {
    if (Buffer.isBuffer(part)) chunks.push(part);
  }
  const audio = Buffer.concat(chunks);
  if (audio.length < 1024) throw new Error('Edge TTS returned empty audio');
  return audio;
}

export async function edgeTtsSynth(
  text: string,
  opts: { voice?: string; rate?: string; outputFormat?: string } = {},
): Promise<Buffer> {
  const voice = opts.voice && ALLOWED.has(opts.voice) ? opts.voice : EDGE_VOICES.female;
  const rate = opts.rate ?? '+0%';
  const outputFormat = opts.outputFormat ?? OUTPUT_FORMAT;

  const order: Candidate[] = winner ? [winner, ...CANDIDATES.filter((c) => c !== winner)] : CANDIDATES;
  let lastErr: Error | null = null;
  for (const cand of order) {
    try {
      applyCandidate(cand);
      const audio = await synthOnce(text, voice, rate, outputFormat);
      winner = cand;
      return audio;
    } catch (err) {
      lastErr = err as Error;
    }
  }
  throw lastErr ?? new Error('Edge TTS failed');
}
