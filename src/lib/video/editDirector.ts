/**
 * Edit Director AI — the master editor brain.
 *
 * Owner brief: "Perfect edit master ho. Jo pehle video generator ke edits ko
 * behatar tarike se instruction de… kese kya edit hona chahiye, kese kab kis
 * voice me konsa sound… background me jo dabega bhi nahi aur thoda thoda feel
 * bhi de… kaha kesa motion vfx, cut, fast slow."
 *
 * Outputs a per-scene EDIT PLAN the video engine (assemble.ts + the SFX
 * timeline) actually executes: transition vocabulary, camera motion, text
 * animation, SFX cues (whoosh/pop/impact/riser — subtle, never over voice),
 * and hard "never" rules. NO MUSIC EVER (owner: copyright) — SFX only.
 *
 * AI chain: Gemini → Pollinations → deterministic template.
 */

import type { Product } from '../types';
import { resolveSecret } from '../store';
import { geminiKeyPool } from '../providers/text';
import { editForBeat, videoSeed } from './scriptSync';

export interface SfxCue {
  /** Seconds from video start (absolute on the 30s timeline). */
  t: number;
  type: 'impact' | 'whoosh' | 'pop' | 'riser';
}

export interface SceneDirection {
  id: number;
  transition: 'whip' | 'zoomPunch' | 'slideUp' | 'glitch' | 'cut';
  motion: 'pushIn' | 'slideL' | 'slideR' | 'punch' | 'static';
  textAnim: 'slam' | 'pop' | 'typewriter' | 'slideUp';
  /** SFX cues inside this scene (t = seconds from scene start). */
  sfx: { t: number; type: SfxCue['type'] }[];
  voiceRate: number;
  note: string;
}

export interface EditPlan {
  scenes: SceneDirection[];
  /** Absolute SFX timeline for the audio mix (seconds from 0). */
  sfx: SfxCue[];
  soundDesign: { music: string; sfxLevel: string; ambience: string };
  donts: string[];
  source: 'ai' | 'template';
  /** Diagnostic: why the AI engines fell back (empty when source === 'ai'). */
  aiNote?: string;
}

// ── AI chain (shared shape with hookScript, self-contained) ─────────────────

export const lastAiErrors: string[] = [];

async function chatText(system: string, user: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + Math.max(timeoutMs, 48000);
  lastAiErrors.length = 0;
  const keys = await geminiKeyPool(); // Task-47: backup-brain key rotation (5 Google accounts)
  for (const key of keys) {
    const models = [
      process.env.GEMINI_TEXT_MODEL,
      'gemini-flash-latest', // Dec-2026 current alias (verified in models.list)
      'gemini-flash-lite-latest',
      'gemini-3.8-flash',
      'gemini-3.5-flash',
      'gemini-3.1-flash-lite',
      'gemini-pro-latest',
    ].filter((m): m is string => Boolean(m));
    for (const model of models) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${system}\n\n${user}` }] }],
            generationConfig: { temperature: 0.9, maxOutputTokens: 8192 },
          }),
          signal: AbortSignal.timeout(Math.min(28000, Math.max(3000, deadline - Date.now()))),
          cache: 'no-store',
        });
        const j = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
          error?: { message?: string };
        };
        const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        if (text.trim()) return text.trim();
        const msg = j.error?.message ?? `HTTP ${res.status} no text`;
        lastAiErrors.push(`${model}: ${msg.slice(0, 240)}`);
        if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) break; // only stop on real key errors; quota errors continue (separate buckets)
      } catch (err) {
        lastAiErrors.push(`${model}: ${((err as Error)?.message ?? String(err)).slice(0, 240)}`);
      }
      if (Date.now() > deadline) break;
    }
    if (Date.now() > deadline) break;
  }
  try {
    const res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'openai',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: AbortSignal.timeout(Math.min(28000, Math.max(3000, deadline - Date.now()))),
      cache: 'no-store',
    });
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = j.choices?.[0]?.message?.content ?? '';
    if (text.trim()) return text.trim();
    lastAiErrors.push('pollinations: no text');
  } catch (err) {
    lastAiErrors.push(`pollinations: ${((err as Error)?.message ?? String(err)).slice(0, 240)}`);
  }
  throw new Error(`no AI text engine reachable — ${lastAiErrors.join(' | ')}`);
}

function parseJSONBlock<T>(raw: string): T | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(raw);
  const body = fenced?.[1] ?? raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

// ── The editor prompt ────────────────────────────────────────────────────────

const SYSTEM = `You are a world-class short-form VIDEO EDITOR (retention-editing expert, MrBeast-level pacing). The hook script is the MASTER TIMELINE — every cut serves what the voice says at that moment (tagada, punchy, high-energy editing; zero dead air). You output the EDIT PLAN for a FAST 58-second 9:16 YouTube Short built from real product photos (Ken Burns motion engine, kinetic text, transition vocabulary). Cuts are TIGHT (2-4s), the energy never drops, and every product gets EQUAL screen time. The vibe is lifestyle/status — premium brand ad energy, never a catalog: bold type, dynamic motion, confident swagger.

YOUR JOB — keep the viewer's eyes glued EVERY second:
- A visual event EVERY ~2 SECONDS: a cut, whip, zoom punch, text slam, or SFX hit. Never a static hold without a reason.
- Match edit energy to the voiceover beats: hook = fastest, product teases = punchy, payoff/CTA = biggest hit.

ALLOWED VALUES ONLY:
- transition: "whip" | "zoomPunch" | "slideUp" | "glitch" | "cut"
- motion: "pushIn" | "slideL" | "slideR" | "punch" | "static"
- textAnim: "slam" | "pop" | "typewriter" | "slideUp"
- sfx type: "impact" | "whoosh" | "pop" | "riser"

SOUND DESIGN RULES (hard):
- MUSIC: NONE. NEVER. (copyright — owner rule). "music" must be "none".
- SFX sit at -16 to -22 dB UNDER the voice — subtle feel, NEVER louder than speech.
- Ambience: at most a very soft air bed (-28 dB) that never masks the voice.

Output STRICT JSON only:
{"scenes":[{"id":0,"transition":"zoomPunch","motion":"punch","textAnim":"slam","sfx":[{"t":0,"type":"impact"},{"t":1.2,"type":"whoosh"}],"voiceRate":1.06,"note":"hard hook hit"}],
 "sfx":[{"t":0,"type":"impact"}],
 "soundDesign":{"music":"none","sfxLevel":"-18dB under voice","ambience":"soft air bed -28dB"},
 "donts":["no music", "no sfx over voice", "no static hold > 2.5s"]}
- "sfx" per scene uses t = seconds FROM THAT SCENE'S START; the top-level "sfx" array repeats the key cues as ABSOLUTE seconds from video start for the mix.
- voiceRate: 1.05-1.25 (the voice is FAST and punchy on every scene).`;

function templateEditPlan(
  scenes: { id: number; durationSec: number }[],
  seed = 0,
): EditPlan {
  // Variety by default (owner: "edit hamesha same tarah se hota hai") — the
  // same seeded beat table the engine uses, so the template cut rotates too.
  const beats = ['hook', 'tease', 'proof', 'loop', 'escalate', 'tease', 'proof', 'loop'];
  const out: SceneDirection[] = scenes.map((sc, i) => {
    const beat = i === 0 ? 'hook' : i === scenes.length - 1 ? 'cta' : beats[i % beats.length];
    const e = editForBeat(beat, i, seed);
    return {
      id: sc.id,
      transition: e.transition,
      motion: e.camera === 'crashZoom' || e.camera === 'fpvFly' ? 'punch' : e.camera === 'whipSettle' ? 'slideL' : e.camera === 'dollZoom' || e.camera === 'orbit' ? 'pushIn' : 'slideR',
      textAnim: e.textAnim,
      sfx: [{ t: 0, type: e.sfx }],
      voiceRate: 1.08 + ((i * 7 + seed) % 12) * 0.012, // 1.08–1.22 seeded (fast, Task-31)
      note: `beat: ${beat}`,
    };
  });
  const sfx: SfxCue[] = [];
  let t = 0;
  for (const sc of scenes) {
    for (const c of out[sc.id]?.sfx ?? []) sfx.push({ t: Math.round((t + c.t) * 10) / 10, type: c.type });
    t += sc.durationSec;
  }
  sfx.push({ t: Math.max(0, t - 0.85), type: 'riser' });
  sfx.push({ t: Math.round(t * 10) / 10, type: 'impact' });
  return {
    scenes: out,
    sfx,
    soundDesign: { music: 'none', sfxLevel: '-18dB under voice', ambience: 'soft air bed -28dB' },
    donts: ['no music', 'no sfx over voice', 'no static hold > 2.5s'],
    source: 'template',
  };
}

// ── Public API ───────────────────────────────────────────────────────────────

export async function generateEditPlan(
  script: string,
  scenes: { id: number; durationSec: number; textOverlay?: string | null }[],
  products: Product[],
  seed = 0,
): Promise<EditPlan> {
  const starts: number[] = [];
  let acc = 0;
  for (const sc of scenes) {
    starts.push(acc);
    acc += sc.durationSec;
  }
  try {
    const user = [
      `VOICEOVER SCRIPT: ${script.slice(0, 900)}`,
      `SCENES (id | start | duration | on-screen text):`,
      scenes.map((s, i) => `${s.id} | ${starts[i]}s | ${s.durationSec}s | ${s.textOverlay ?? ''}`).join('\n'),
      `PRODUCTS: ${products.map((p) => p.name).join(' | ')}`,
      `TASK: output the edit plan for this exact timeline, STRICT JSON as specified.`,
    ].join('\n');
    const raw = await chatText(SYSTEM, user, 24000);
    const parsed = parseJSONBlock<{
      scenes?: SceneDirection[];
      sfx?: SfxCue[];
      soundDesign?: EditPlan['soundDesign'];
      donts?: string[];
    }>(raw);
    const planScenes = (parsed?.scenes ?? []).filter((s) => s && typeof s.id === 'number');
    if (planScenes.length >= Math.max(2, Math.floor(scenes.length / 2))) {
      // Normalize: absolute SFX — prefer the plan's absolute list, else derive.
      const abs: SfxCue[] = (parsed?.sfx ?? [])
        .filter((c) => c && typeof c.t === 'number' && ['impact', 'whoosh', 'pop', 'riser'].includes(c.type))
        .map((c) => ({ t: Math.max(0, Math.round(c.t * 10) / 10), type: c.type }));
      if (!abs.length) {
        for (const s of planScenes) {
          const st = starts[scenes.findIndex((x) => x.id === s.id)] ?? 0;
          for (const c of s.sfx ?? []) abs.push({ t: Math.round((st + (c.t ?? 0)) * 10) / 10, type: c.type });
        }
      }
      return {
        scenes: planScenes,
        sfx: abs.sort((a, b) => a.t - b.t),
        soundDesign: parsed?.soundDesign ?? { music: 'none', sfxLevel: '-18dB under voice', ambience: 'soft air bed -28dB' },
        donts: parsed?.donts ?? ['no music', 'no sfx over voice'],
        source: 'ai',
      };
    }
    lastAiErrors.push('ai reply had too few scenes');
  } catch (err) {
    lastAiErrors.push(`ai: ${((err as Error)?.message ?? String(err)).slice(0, 200)}`);
  }
  return { ...templateEditPlan(scenes, seed), aiNote: lastAiErrors.join(' | ') };
}

/** Merge the director's SFX over the engine's default timeline (plan wins). */
export function mergeSfx(
  base: { t: number; type: SfxCue['type'] }[],
  plan: SfxCue[],
): SfxCue[] {
  const seen = new Set(plan.map((c) => `${Math.round(c.t * 2)}:${c.type}`));
  const out: SfxCue[] = [...plan];
  for (const c of base) {
    if (!seen.has(`${Math.round(c.t * 2)}:${c.type}`)) out.push(c);
  }
  return out.sort((a, b) => a.t - b.t);
}
