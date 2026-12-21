/**
 * Hook Script Writer AI — the retention script brain.
 *
 * Owner brief: "Viewer ko starting se leke end tak har baar curiosity, kick,
 * hook milna chahiye — every 2 second usi hook milte rahe. Sirf 5 second hook
 * se kaam nahi hoga. Poora video hi hook hona chahiye. Har ek words. Line.
 * Words. Video ka full script."
 *
 * Writes the FULL voiceover as a hook ladder: every ~2 s a new curiosity gap /
 * pattern-interrupt / mini-cliffhanger, delivery notes per line, and an
 * explicit "never say this" list. FACT RULE: only real product data (name,
 * price, ★rating, highlights) — never invented numbers or claims (Task-11).
 *
 * AI chain: Gemini (dashboard key) → Pollinations (keyless) → deterministic
 * template. NEVER blocks the pack on failure.
 */

import type { Product } from '../types';
import { resolveSecret } from '../store';

export interface HookSegment {
  /** Time window on the 30s timeline, e.g. "0-2". */
  t: string;
  line: string;
  beat: 'hook' | 'loop' | 'tease' | 'proof' | 'escalate' | 'cta' | string;
  direction: string;
}

export interface HookScript {
  full: string;
  segments: HookSegment[];
  donts: string[];
  language: 'en' | 'hi';
  source: 'ai' | 'template';
  /** Diagnostic: why the AI engines fell back (empty when source === 'ai'). */
  aiNote?: string;
}

// ── AI text chain (bounded) ──────────────────────────────────────────────────

export const lastAiErrors: string[] = [];

async function chatText(system: string, user: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + Math.max(timeoutMs, 48000);
  lastAiErrors.length = 0;

  // 1) Gemini — the dashboard Providers key (primary brain).
  const key =
    (await resolveSecret('GEMINI_API_KEY')) ??
    (await resolveSecret('GOOGLE_API_KEY'));
  if (key) {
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
            generationConfig: { temperature: 1.0, maxOutputTokens: 8192 },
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
  }

  // 2) Pollinations — keyless public text AI (fair use).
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

import { segmentTimeline, type ScriptLine } from './scriptSync';

// ── Real product facts only (Task-11: never invent) ─────────────────────────

function facts(products: Product[]): string {
  return products
    .map((p, i) => {
      const bits = [`#${i + 1}: ${p.name}`];
      if (p.price?.value) bits.push(`price ${p.price.value}${p.price.currency ? ' ' + p.price.currency : ''}`);
      if (p.rating) bits.push(`★ ${p.rating}`);
      (p.highlights ?? []).slice(0, 2).forEach((h) => bits.push(`highlight: ${h}`));
      if (p.category) bits.push(`category: ${p.category}`);
      return bits.join(' | ');
    })
    .join('\n');
}

// ── The retention prompt (the owner's brief, engineered) ────────────────────

const SYSTEM = `You are India's #1 short-form video SCRIPTWRITER for 90-second YouTube Shorts (9:16). Your obsession: RETENTION. The voice speaks at a NATURAL, clear human pace — never write more than ~230 words total (the speech must FIT comfortably at natural pace; a rushed voice that blurs words is a FAILURE).

THE HOOK NEVER STOPS:
- A NEW curiosity kick lands every 3-4 seconds (22-28 segments over 90s) — a question, a tease, a pattern-interrupt, a mini-cliffhanger, a "wait for it".
- NOT just the first 5 seconds. THE WHOLE VIDEO IS ONE CONTINUOUS HOOK CHAIN. No filler. No dead air. No "so guys, in this video" intros. Every single line must make the viewer NEED the next second.
- Lines are SPOKEN and clear (7-14 words each). ~200-230 words total for 90 seconds — natural breathing pace, NO cramming.
- Structure: 0-4s stop-the-scroll hook → open loops that stack → each product = name tease + ONE real detail + micro-cliffhanger to the next → final 5s = payoff + CTA.
- Give each line a delivery note (tone: urgent / whispered / excited / friendly / punchy) and a beat tag.
- Include a "donts" list: what the voiceover must NEVER say.

LANGUAGE: natural conversational HINGLISH (Hindi + English mix in Latin letters — the way Indian creators talk), unless told English.
FACT RULE: use ONLY the real product facts provided. NEVER invent numbers, discounts, warranty, health claims, or ratings.

Output STRICT JSON only, no prose:
{"segments":[{"t":"0-4","line":"...","beat":"hook|loop|tease|proof|escalate|cta","direction":"..."}],"donts":["..."]} — t windows ~3-4s each covering 0-90s.`;

function templateHookScript(products: Product[], siteName: string, language: 'en' | 'hi'): HookScript {
  // NOTE: template line timing is recomputed on the 58s weighted grid below
  // (see segmentTimeline) — the fixed 2s labels from the 30s era are gone.
  const p1 = products[0];
  const last = products[products.length - 1] ?? p1;
  const priceOf = (p?: Product) => (p?.price?.value ? `${p.price.value}` : '');
  const segments: HookSegment[] =
    language === 'hi'
      ? [
          { t: '0-2', line: 'Ruko! Yeh cheez aapne nahi dekhi.', beat: 'hook', direction: 'urgent, whispered' },
          { t: '2-4', line: `${products.length} picks hain — last wali sabse khatarnak.`, beat: 'loop', direction: 'punchy' },
          ...products.slice(0, 5).map((p, i) => ({
            t: `${4 + i * 4}-${8 + i * 4}`,
            line: `#${i + 1}: ${p.name.slice(0, 28)}${priceOf(p) ? ` — sirf ${priceOf(p)}` : ''}. Ruko, aur bhi hai…`,
            beat: i === products.length - 1 ? 'escalate' : 'tease',
            direction: 'excited, quick',
          })),
          { t: '24-27', line: `Ab woh cheez jo aap dhoondh rahe the…`, beat: 'escalate', direction: 'build-up' },
          { t: '27-30', line: `${siteName} pe abhi — link neeche, SHOP NOW!`, beat: 'cta', direction: 'punchy payoff' },
        ]
      : [
          { t: '0-2', line: 'Wait — you have NOT seen this one.', beat: 'hook', direction: 'urgent, whispered' },
          { t: '2-4', line: `${products.length} picks — the last one is the craziest.`, beat: 'loop', direction: 'punchy' },
          ...products.slice(0, 5).map((p, i) => ({
            t: `${4 + i * 4}-${8 + i * 4}`,
            line: `#${i + 1}: ${p.name.slice(0, 28)}${priceOf(p) ? ` — just ${priceOf(p)}` : ''}. But wait…`,
            beat: i === products.length - 1 ? 'escalate' : 'tease',
            direction: 'excited, quick',
          })),
          { t: '24-27', line: `Now, the one you have been waiting for…`, beat: 'escalate', direction: 'build-up' },
          { t: '27-30', line: `${siteName} — link below. SHOP NOW!`, beat: 'cta', direction: 'punchy payoff' },
        ];
  // Retime every line onto the 58s weighted grid (chars/rate — see scriptSync).
  const grid = segmentTimeline(segments as unknown as ScriptLine[], 90);
  const timed = segments.map((seg, i) => ({
    ...seg,
    t: `${Math.round(grid[i]?.start ?? 0)}-${Math.round(grid[i]?.end ?? 0)}`,
  }));
  return {
    full: timed.map((s) => s.line).join(' '),
    segments: timed,
    donts: ['no fake discounts or warranties', 'no medical claims', 'no filler intros'],
    language,
    source: 'template',
  };
}

// ── Public API ───────────────────────────────────────────────────────────────

export async function generateHookScript(
  products: Product[],
  siteName: string,
  opts: { language?: 'en' | 'hi'; durationSec?: number } = {},
): Promise<HookScript> {
  const language = opts.language === 'en' ? 'en' : 'hi';
  const dur = opts.durationSec ?? 90;
  if (!products.length) return templateHookScript([], siteName, language);
  try {
    const user = [
      `SITE: ${siteName}`,
      `LANGUAGE MODE: ${language === 'hi' ? 'HINGLISH (Hindi+English mix, Latin script)' : 'English'}`,
      `VIDEO: ${dur}s, ${products.length} product(s) + CTA end card.`,
      `REAL PRODUCT FACTS (use only these):`,
      facts(products),
      `TASK: write the FULL ${dur}s voiceover as the hook ladder (a new kick every ~2s), STRICT JSON as specified.`,
    ].join('\n');
    const raw = await chatText(SYSTEM, user, 24000);
    const parsed = parseJSONBlock<{ segments?: HookSegment[]; donts?: string[] }>(raw);
    const segments = (parsed?.segments ?? []).filter((s) => s && typeof s.line === 'string' && s.line.trim());
    if (segments.length >= 3) {
      return {
        full: segments.map((s) => s.line.trim()).join(' '),
        segments,
        donts: parsed?.donts ?? [],
        language,
        source: 'ai',
      };
    }
    lastAiErrors.push('ai reply had <3 segments');
  } catch (err) {
    lastAiErrors.push(`ai: ${((err as Error)?.message ?? String(err)).slice(0, 200)}`);
  }
  return { ...templateHookScript(products, siteName, language), aiNote: lastAiErrors.join(' | ') };
}
