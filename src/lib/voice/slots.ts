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

const SLOT_DEFS: SlotDef[] = [
  {
    id: 'elevenlabs',
    label: 'Slot 1 · ElevenLabs',
    voice: 'owner-designed female (Voice Design)',
    freeQuota: '10,000 credits/mo ≈ 20,000 API chars (Flash)',
    hindiFemale: 'Hinglish female — apni design ki hui awaaz',
    needsKey: 'ELEVENLABS_API_KEY',
    monthlyLimitChars: 18000, // shift BEFORE the 20,000-char free wall
  },
  {
    id: 'gemini',
    label: 'Slot 2 · Gemini TTS (Google)',
    voice: 'Aoede — Indian-styled female',
    freeQuota: 'free tier — TTS models ₹0, daily request quota',
    hindiFemale: 'Hindi (hi-IN) GA + Hinglish — female',
    needsKey: 'GEMINI_API_KEY',
    monthlyLimitChars: 240000, // sanity cap — the real limit is daily, one video/day is far below it
  },
  {
    id: 'edge',
    label: 'Slot 3 · Microsoft Edge (keyless)',
    voice: 'hi-IN-SwaraNeural',
    freeQuota: 'free — no key, no signup',
    hindiFemale: 'Shuddh Hindi female (Swara) + Indian-English female',
    needsKey: null,
    monthlyLimitChars: null, // effectively unlimited
    paused: 'Vercel se abhi block — endpoint connection fail karta hai (baad me dobara try karenge)',
  },
  {
    id: 'speechify',
    label: 'Slot 4 · Speechify API',
    voice: 'simba-multilingual female',
    freeQuota: '500,000 chars/mo free (commercial use listed)',
    hindiFemale: 'Hindi + Hinglish — female',
    needsKey: 'SPEECHIFY_API_KEY',
    monthlyLimitChars: 450000, // shift BEFORE the 500,000-char free wall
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
    note: 'Free-tier slot rotation: each slot is a HINDI/HINGLISH FEMALE voice; the app shifts to the next slot BEFORE a free monthly quota runs out. MIA DESI (our own) is the unlimited final fallback — the video voice never dies.',
    slots,
  };
}
