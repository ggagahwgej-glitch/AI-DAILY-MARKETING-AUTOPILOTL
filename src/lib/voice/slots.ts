/**
 * Task-44/46 — FREE-TIER VOICE SLOT ROTATION (owner, 12-25/26: "Free tire
 * wale dhundho… Khatam hone se pehle hi hum dusre me shift karenge… Main
 * problem hindi, hinglish ka hai. Ladki ka… YouTube, Instagram, Facebook pe
 * koi copyright na aye… gemini ka 4 slot aur banao, alag alag account ka api
 * dalunga").
 *
 * COPYRIGHT-SAFE ROTATION ONLY (owner rule): every slot is a HINDI/HINGLISH
 * FEMALE voice from a service whose terms ALLOW commercial use of the audio.
 *
 *  SLOT 1-5  Gemini TTS (Google) — FIVE FREE KEYS from FIVE different Google
 *            accounts (GEMINI_API_KEY, _2, _3, _4, _5 — each account has its
 *            own free daily quota on its own AI Studio project). Aoede =
 *            Indian-styled female, Hindi (hi-IN) GA, Hinglish native.
 *            Commercial output allowed, no attribution. When one account's
 *            daily wall hits, the NEXT account takes the very next video.
 *  SLOT 6    Speechify API — 500,000 chars/mo free, commercial use listed
 *            in the plan (needs SPEECHIFY_API_KEY — free signup).
 *  FALLBACK  MIA DESI — our own Priyamvada native-Hindi female, UNLIMITED —
 *            if every cloud slot is spent/failing the video still speaks.
 *
 * OUT (copyright-safe rule): ElevenLabs FREE plan (non-commercial license +
 * mandatory attribution — un-pause only with a paid Starter plan) and Edge
 * TTS (unofficial endpoint, Microsoft states no commercial-use terms — also
 * crashed the Vercel lambda).
 *
 * Usage metered PER SLOT PER MONTH in our db; a slot retires the moment the
 * next script would cross its soft quota — credits never exhaust mid-video.
 */

import { readDB, updateDB, resolveSecret } from '../store';
import { cloudTtsPcm, type CloudSlotEngine } from './pack';
import { textToIndianScript } from './hinglishG2p';

export interface VoiceSlotStatus {
  id: string;
  label: string;
  voice: string;
  freeQuota: string;
  hindiFemale: string;
  /** env/secret that must exist for this slot to be usable (null = no key needed) */
  needsKey: string | null;
  ready: boolean;
  /** true for the slot that would speak the NEXT video */
  active: boolean;
  usedCharsThisMonth: number;
  monthlyLimitChars: number | null;
  usedPct: number | null;
  pausedReason?: string;
}

interface SlotDef {
  /** unique id — usage meter + UI key */
  uid: string;
  engine: CloudSlotEngine;
  label: string;
  voice: string;
  freeQuota: string;
  hindiFemale: string;
  /** secret that holds THIS slot's API key (null = keyless) */
  needsKey: string | null;
  /** soft monthly character budget — the slot retires BEFORE the real free wall */
  monthlyLimitChars: number | null;
  paused?: string;
}

const geminiSlot = (n: number): SlotDef => ({
  uid: n === 1 ? 'gemini' : `gemini${n}`,
  engine: 'gemini',
  label: n === 1
    ? 'Slot 1 · Gemini TTS (Google account #1) — COMMERCIAL SAFE'
    : `Slot 1${'abcde'[n - 2]} · Gemini TTS (Google account #${n}) — COMMERCIAL SAFE`,
  voice: 'Aoede — Indian-styled female',
  freeQuota: 'free tier — is account ka apna daily quota (₹0)',
  hindiFemale: 'Hindi (hi-IN) GA + Hinglish — female',
  needsKey: n === 1 ? 'GEMINI_API_KEY' : `GEMINI_API_KEY_${n}`,
  monthlyLimitChars: 240000, // sanity cap — the real wall is daily; 1 video/day is far below it
});

const SLOT_DEFS: SlotDef[] = [
  geminiSlot(1),
  geminiSlot(2),
  geminiSlot(3),
  geminiSlot(4),
  geminiSlot(5),
  {
    uid: 'speechify',
    engine: 'speechify',
    label: 'Slot 2 · Speechify API — COMMERCIAL SAFE',
    voice: 'simba-multilingual female',
    freeQuota: '500,000 chars/mo free (commercial use listed in the plan)',
    hindiFemale: 'Hindi + Hinglish — female',
    needsKey: 'SPEECHIFY_API_KEY',
    monthlyLimitChars: 450000, // shift BEFORE the 500,000-char free wall
  },
  {
    uid: 'elevenlabs',
    engine: 'elevenlabs',
    label: 'ElevenLabs — rotation se BAHAR (license risk)',
    voice: 'owner-designed female (Voice Design)',
    freeQuota: '10,000 credits/mo ≈ 20,000 API chars (Flash)',
    hindiFemale: 'Hinglish female — apni design ki hui awaaz',
    needsKey: 'ELEVENLABS_API_KEY',
    monthlyLimitChars: 18000,
    paused: 'FREE plan NON-COMMERCIAL hai + attribution zaroori — YouTube/IG/FB copyright-safe rule ke liye published videos me band. Paid Starter (~$5/mo) me commercial license milta hai — tab chalu karenge.',
  },
  {
    uid: 'edge',
    engine: 'edge',
    label: 'Edge TTS — rotation se BAHAR (terms gray + Vercel crash)',
    voice: 'hi-IN-SwaraNeural',
    freeQuota: 'free — no key, no signup',
    hindiFemale: 'Shuddh Hindi female (Swara) + Indian-English female',
    needsKey: null,
    monthlyLimitChars: null,
    paused: 'Microsoft is free endpoint ki commercial-use terms clearly nahi deta — copyright-safe rule ke liye band (plus Vercel lambda crash).',
  },
];

const monthKey = () => new Date().toISOString().slice(0, 7); // 'YYYY-MM'

async function slotReady(def: SlotDef): Promise<boolean> {
  if (def.paused) return false;
  if (!def.needsKey) return true;
  if (def.uid === 'gemini') {
    // account #1 historically also accepted GOOGLE_API_KEY
    return Boolean((await resolveSecret('GEMINI_API_KEY')) ?? (await resolveSecret('GOOGLE_API_KEY')));
  }
  return Boolean(await resolveSecret(def.needsKey));
}

function usedChars(usage: Record<string, Record<string, number>> | undefined, uid: string): number {
  return usage?.[uid]?.[monthKey()] ?? 0;
}

/** The slot that would speak the NEXT video (first ready + quota-left), or
 *  null = every cloud slot spent/missing → MIA DESI local fallback. */
async function pickSlot(scriptChars: number): Promise<{ def: SlotDef; index: number } | null> {
  const db = await readDB();
  const usage = db.voiceSlots?.usage;
  for (let i = 0; i < SLOT_DEFS.length; i++) {
    const def = SLOT_DEFS[i];
    if (!(await slotReady(def))) continue;
    if (def.monthlyLimitChars != null && usedChars(usage, def.uid) + scriptChars > def.monthlyLimitChars) continue; // nearly spent — shift!
    return { def, index: i };
  }
  return null;
}

async function recordSlotUse(uid: string, chars: number): Promise<void> {
  await updateDB((db) => {
    if (!db.voiceSlots) db.voiceSlots = { usage: {} };
    if (!db.voiceSlots.usage[uid]) db.voiceSlots.usage[uid] = {};
    const m = monthKey();
    db.voiceSlots.usage[uid][m] = (db.voiceSlots.usage[uid][m] ?? 0) + chars;
  });
}

/**
 * Synthesize the FULL script through the first usable cloud slot (single
 * take — the sacred stutter-free rule, and quota-efficient: one call per
 * video). A Gemini account that hits its daily wall throws and the NEXT
 * account's key takes the same video immediately. Returns null when every
 * cloud slot is spent/failing — the caller then uses the unlimited local
 * MIA DESI engine, so the video NEVER loses its voice.
 */
export async function cloudVoiceBySlots(script: string): Promise<{ pcm: Buffer; engineLabel: string; voiceLabel: string; slotId: string } | null> {
  const text = script.trim();
  if (!text) return null;
  const db = await readDB();
  const usage = db.voiceSlots?.usage;
  const failures: string[] = [];
  for (let i = 0; i < SLOT_DEFS.length; i++) {
    const def = SLOT_DEFS[i];
    if (!(await slotReady(def))) { failures.push(`${def.uid}: no key`); continue; }
    if (def.monthlyLimitChars != null && usedChars(usage, def.uid) + text.length > def.monthlyLimitChars) {
      failures.push(`${def.uid}: free quota nearly spent this month — shifting`);
      continue;
    }
    try {
      // ElevenLabs / Edge / Speechify speak DEVANAGARI (shuddh Hindi diction,
      // English words transliterated the Indian way — our own G2P's trick);
      // Gemini speaks the raw Roman Hinglish natively.
      const input = def.engine === 'gemini' ? text : textToIndianScript(text);
      const out = await cloudTtsPcm(def.engine, input, def.needsKey);
      await recordSlotUse(def.uid, text.length);
      return {
        pcm: out.pcm,
        engineLabel: `${def.label} (${def.freeQuota}) — ${out.voiceLabel}`,
        voiceLabel: out.voiceLabel,
        slotId: def.uid,
      };
    } catch (err) {
      failures.push(`${def.uid}: ${String((err as Error)?.message ?? err).slice(0, 140)}`);
    }
  }
  // surfaced for diagnostics — the caller logs this when falling back
  (globalThis as Record<string, unknown>).__voiceSlotFailures = failures;
  return null;
}

/** Dashboard / ?probe=slots — full slot board with usage meters. */
export async function slotStatuses(): Promise<{ activeSlot: string; note: string; slots: VoiceSlotStatus[] }> {
  const db = await readDB();
  const usage = db.voiceSlots?.usage;
  const pick = await pickSlot(0);
  const slots: VoiceSlotStatus[] = [];
  for (const def of SLOT_DEFS) {
    const used = usedChars(usage, def.uid);
    slots.push({
      id: def.uid,
      label: def.label,
      voice: def.voice,
      freeQuota: def.freeQuota,
      hindiFemale: def.hindiFemale,
      needsKey: def.needsKey,
      ready: await slotReady(def),
      active: pick?.def.uid === def.uid,
      usedCharsThisMonth: used,
      monthlyLimitChars: def.monthlyLimitChars,
      usedPct: def.monthlyLimitChars ? Math.min(100, Math.round((used / def.monthlyLimitChars) * 100)) : null,
      ...(def.paused ? { pausedReason: def.paused } : {}),
    });
  }
  return {
    activeSlot: pick ? pick.def.label : 'MIA DESI local (Priyamvada) — unlimited fallback',
    note: 'COPYRIGHT-SAFE free-tier slot rotation (owner rule: YouTube/IG/FB pe koi copyright na aye): FIVE Gemini TTS slots (Aoede, Hindi/Hinglish female, COMMERCIAL SAFE) — each on its OWN Google account free key (GEMINI_API_KEY.._5), daily limit aane par agla account — phir Speechify API, phir MIA DESI (apni, unlimited). ElevenLabs free (non-commercial) aur Edge TTS (gray terms) published videos se BAHAR hain.',
    slots,
  };
}
