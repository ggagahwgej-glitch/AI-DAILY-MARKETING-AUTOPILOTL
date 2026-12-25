/**
 * Task-44 — FREE-TIER VOICE SLOT ROTATION (owner, 12-25, verbatim:
 * "Understand. Esliye plan badlo. Free tire wale total 5-10 dhundho. Konsa
 * kitna credit deta hai dekho. Eleven lab se jitna bhi free me per month
 * banta hai utna bhi kafi hai hamare liye. ... Ek taraf hum unke voice use
 * karenge. Khatam hone se pehle hi hum dusre me shift karenge ... Main
 * problem hindi, hinglish ka hai. Ladki ka.")
 *
 * RESEARCH (Dec 2026, verified):
 *  SLOT 1  ElevenLabs  — free: 10,000 credits/mo; API Flash/Turbo = 0.5
 *                        credit/char → ~20,000 chars/mo ≈ 20 Hinglish videos.
 *                        Hindi ✓ (multilingual v2 / flash v2.5). Needs the
 *                        owner's OWN female voice (Voice Design — free plan
 *                        can't call library/premade voices via API, the 402).
 *                        ⚠ free plan = non-commercial + "elevenlabs.io"
 *                        attribution in the title (owner informed).
 *  SLOT 2  Gemini TTS  — free tier (AI Studio key, already saved): TTS models
 *                        free of charge, Hindi (hi-IN) GA, female voices
 *                        (Aoede…). Daily request quota — 1 call/day is plenty.
 *  SLOT 3  Edge TTS    — Microsoft neural voices via the keyless Read-aloud
 *                        endpoint, ₹0, NO signup: hi-IN-SwaraNeural = REAL
 *                        HINDI FEMALE neural voice. Effectively unlimited.
 *  SLOT 4  Speechify   — developer API free plan: 500,000 chars/month (largest
 *                        free allowance found), commercial use listed in the
 *                        plan; Hindi on simba-multilingual. Needs free signup
 *                        + SPEECHIFY_API_KEY pasted in Providers.
 *  FALLBACK MIA DESI   — our own Priyamvada native-Hindi female, UNLIMITED —
 *                        if every slot fails the video still gets a voice.
 *
 * Also researched (future slots, need owner signup): Azure Speech F0 (500K
 * chars/mo, hi-IN-SwaraNeural — but MS Product Terms grant commercial output
 * rights to PAID tier only), Amazon Polly free tier (5M std chars/mo 12
 * months, Aditi/Kajal Hindi female, commercial ✓), Google Cloud TTS (4M
 * Standard chars/mo free, hi-IN-Standard-A female, commercial ✓), Unreal
 * Speech (250K chars/mo, no card, commercial ✓ — Hindi to verify).
 *
 * ROTATION RULE (owner: "Khatam hone se pehle hi hum dusre me shift"): usage
 * is metered PER SLOT PER MONTH in our own db; a slot retires the moment the
 * next script would cross ~90% of its free quota, and the NEXT slot takes
 * over — credits are never exhausted mid-video.
 *
 * EVERY slot is a HINDI/HINGLISH FEMALE voice (owner: "Ladki ka").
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
  id: CloudSlotEngine;
  label: string;
  voice: string;
  freeQuota: string;
  hindiFemale: string;
  needsKey: string | null;
  /** soft monthly character budget — the slot retires at ~90% of the real free quota */
  monthlyLimitChars: number | null;
  /** runtime pause — e.g. Edge TTS kills the serverless lambda from Vercel
   *  (the keyless endpoint blocks Vercel egress → node-edge-tts process kill,
   *  verified in prod 12-25). The slot stays on the board but is skipped. */
  paused?: string;
}

// Task-44c — OWNER RULE (12-26): "YouTube, Instagram, Facebook pe koi
// copyright na aye. Esliye mene tumhe bola tha tum cuno."
// COPYRIGHT-SAFE ROTATION ONLY. Published-video voices must come from
// services whose terms ALLOW commercial use of generated audio:
//   SAFE  Gemini TTS (Google API terms: output yours, commercial OK)
//   SAFE  Speechify API (free plan LISTS commercial use)
//   SAFE  MIA DESI (our own Piper engine — output is ours)
//   OUT   ElevenLabs FREE plan = NON-COMMERCIAL license + mandatory
//         attribution — owner's zero-copyright-risk rule DISQUALIFIES it
//         from published videos. (Paid Starter ≈ $5/mo DOES include a
//         commercial license — if the owner ever buys it, un-pause here.)
//   OUT   Edge TTS = unofficial keyless endpoint, Microsoft states NO
//         commercial-use terms for its output — gray = out (also paused
//         for crashing the Vercel lambda).
//   Future SAFE researched: Amazon Polly free tier (AWS terms: output is
//   yours, commercial OK; 5M std + 1M neural chars/mo free 12 months,
//   Aditi/Kajal Hindi female) and Google Cloud TTS (4M Standard chars/mo
//   free, commercial OK) — both need owner signup, can be added as slots.
const SLOT_DEFS: SlotDef[] = [
  {
    id: 'gemini',
    label: 'Slot 1 · Gemini TTS (Google) — COMMERCIAL SAFE',
    voice: 'Aoede — Indian-styled female',
    freeQuota: 'free tier — TTS models ₹0, daily request quota',
    hindiFemale: 'Hindi (hi-IN) GA + Hinglish — female',
    needsKey: 'GEMINI_API_KEY',
    monthlyLimitChars: 240000, // sanity cap — the real limit is daily, one video/day is far below it
  },
  {
    id: 'speechify',
    label: 'Slot 2 · Speechify API — COMMERCIAL SAFE',
    voice: 'simba-multilingual female',
    freeQuota: '500,000 chars/mo free (commercial use listed in the plan)',
    hindiFemale: 'Hindi + Hinglish — female',
    needsKey: 'SPEECHIFY_API_KEY',
    monthlyLimitChars: 450000, // shift BEFORE the 500,000-char free wall
  },
  {
    id: 'elevenlabs',
    label: 'ElevenLabs — rotation se BAHAR (license risk)',
    voice: 'owner-designed female (Voice Design)',
    freeQuota: '10,000 credits/mo ≈ 20,000 API chars (Flash)',
    hindiFemale: 'Hinglish female — apni design ki hui awaaz',
    needsKey: 'ELEVENLABS_API_KEY',
    monthlyLimitChars: 18000,
    paused: 'FREE plan NON-COMMERCIAL hai + attribution zaroori — YouTube/IG/FB copyright-safe rule ke liye published videos me band. Paid Starter (~$5/mo) me commercial license milta hai — tab chalu karenge.',
  },
  {
    id: 'edge',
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
  if (def.id === 'gemini') {
    return Boolean((await resolveSecret('GEMINI_API_KEY')) ?? (await resolveSecret('GOOGLE_API_KEY')));
  }
  return Boolean(await resolveSecret(def.needsKey));
}

function usedChars(usage: Record<string, Record<string, number>> | undefined, id: string): number {
  return usage?.[id]?.[monthKey()] ?? 0;
}

/** The slot that would speak the NEXT video (first ready + quota-left), or
 *  null = every cloud slot spent/missing → MIA DESI local fallback. */
async function pickSlot(scriptChars: number): Promise<{ def: SlotDef; index: number } | null> {
  const db = await readDB();
  const usage = db.voiceSlots?.usage;
  for (let i = 0; i < SLOT_DEFS.length; i++) {
    const def = SLOT_DEFS[i];
    if (!(await slotReady(def))) continue;
    if (def.monthlyLimitChars != null && usedChars(usage, def.id) + scriptChars > def.monthlyLimitChars) continue; // nearly spent — shift!
    return { def, index: i };
  }
  return null;
}

async function recordSlotUse(id: string, chars: number): Promise<void> {
  await updateDB((db) => {
    if (!db.voiceSlots) db.voiceSlots = { usage: {} };
    if (!db.voiceSlots.usage[id]) db.voiceSlots.usage[id] = {};
    const m = monthKey();
    db.voiceSlots.usage[id][m] = (db.voiceSlots.usage[id][m] ?? 0) + chars;
  });
}

/**
 * Synthesize the FULL script through the first usable cloud slot (single
 * take — the sacred stutter-free rule, and quota-efficient: one call per
 * video instead of one per line). Returns null when every cloud slot is
 * spent or failing — the caller then uses the unlimited local MIA DESI
 * engine, so the video NEVER loses its voice.
 */
export async function cloudVoiceBySlots(script: string): Promise<{ pcm: Buffer; engineLabel: string; voiceLabel: string; slotId: string } | null> {
  const text = script.trim();
  if (!text) return null;
  const db = await readDB();
  const usage = db.voiceSlots?.usage;
  const failures: string[] = [];
  for (let i = 0; i < SLOT_DEFS.length; i++) {
    const def = SLOT_DEFS[i];
    if (!(await slotReady(def))) { failures.push(`${def.id}: no key`); continue; }
    if (def.monthlyLimitChars != null && usedChars(usage, def.id) + text.length > def.monthlyLimitChars) {
      failures.push(`${def.id}: free quota nearly spent this month — shifting`);
      continue;
    }
    try {
      // ElevenLabs / Edge / Speechify speak DEVANAGARI (shuddh Hindi diction,
      // English words transliterated the Indian way — our own G2P's trick);
      // Gemini speaks the raw Roman Hinglish natively.
      const input = def.id === 'gemini' ? text : textToIndianScript(text);
      const out = await cloudTtsPcm(def.id, input);
      await recordSlotUse(def.id, text.length);
      return {
        pcm: out.pcm,
        engineLabel: `${def.label} (${def.freeQuota}) — ${out.voiceLabel}`,
        voiceLabel: out.voiceLabel,
        slotId: def.id,
      };
    } catch (err) {
      failures.push(`${def.id}: ${String((err as Error)?.message ?? err).slice(0, 140)}`);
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
    const used = usedChars(usage, def.id);
    slots.push({
      id: def.id,
      label: def.label,
      voice: def.voice,
      freeQuota: def.freeQuota,
      hindiFemale: def.hindiFemale,
      needsKey: def.needsKey,
      ready: await slotReady(def),
      active: pick?.def.id === def.id,
      usedCharsThisMonth: used,
      monthlyLimitChars: def.monthlyLimitChars,
      usedPct: def.monthlyLimitChars ? Math.min(100, Math.round((used / def.monthlyLimitChars) * 100)) : null,
      ...(def.paused ? { pausedReason: def.paused } : {}),
    });
  }
  return {
    activeSlot: pick ? pick.def.label : 'MIA DESI local (Priyamvada) — unlimited fallback',
    note: 'COPYRIGHT-SAFE free-tier slot rotation (owner rule: YouTube/IG/FB pe koi copyright na aye): every slot is a HINDI/HINGLISH FEMALE voice from a service whose terms ALLOW commercial use of the audio — Gemini TTS (Aoede) -> Speechify API -> MIA DESI (our own, unlimited). ElevenLabs free (non-commercial license) and Edge TTS (gray terms) are OUT of published videos. The app shifts to the next slot BEFORE a free monthly quota runs out — the video voice never dies.',
    slots,
  };
}
