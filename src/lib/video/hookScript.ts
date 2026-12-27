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
import { geminiKeyPool } from '../providers/text';

export interface HookSegment {
  /** Time window on the shaped timeline, e.g. "0-2". */
  t: string;
  line: string;
  beat: 'hook' | 'loop' | 'tease' | 'proof' | 'escalate' | 'cta' | string;
  direction: string;
  /** Task-31 sync: 0=hook/loop, 1..5=that product, 6=CTA (video shows what voice says). */
  product?: number;
}


// Word budget is a HARD contract (owner: "59 second me hi sahi tha") — when the
// AI overshoots, drop the least-essential beats (loop > tease > late escalate)
// until the script fits. Product proof lines and the CTA are NEVER dropped, so
// every product keeps its coverage and the voice stays "complete" (it reads
// whatever final script remains, in full).
function enforceWordBudget(segments: HookSegment[], maxWords = 100): HookSegment[] {
  const words = (segs: HookSegment[]) =>
    segs.reduce((n, x) => n + x.line.trim().split(/\s+/).filter(Boolean).length, 0);
  if (words(segments) <= maxWords) return segments;
  const out = [...segments];
  // Round-robin across product blocks — every product loses its droppable lines
  // at the SAME rate so no product ever gets less coverage than another (owner:
  // products must stay equal). loop > tease > escalate; proof/hook/cta never go.
  for (const beat of ['loop', 'tease', 'escalate'] as Array<HookSegment['beat']>) {
    const prods = [...new Set(out.map((s) => s.product ?? 0))];
    let droppedAny = true;
    while (words(out) > maxWords && droppedAny && out.length > 8) {
      droppedAny = false;
      for (const prod of prods) {
        if (words(out) <= maxWords) break;
        for (let i = out.length - 1; i >= 0; i--) {
          const seg = out[i];
          if (seg.beat !== beat || (seg.product ?? 0) !== prod) continue;
          if (beat === 'escalate' && out.filter((x) => x.beat === 'escalate' && (x.product ?? 0) === prod).length <= 1) break;
          out.splice(i, 1);
          droppedAny = true;
          break;
        }
      }
    }
    if (words(out) <= maxWords) break;
  }
  return out;
}

/** Reject AI scripts with missing/reordered product tags before the voice and
 * visuals diverge. The deterministic template is safer than guessing tags. */
export function hasOrderedProductBlocks(segments: HookSegment[], count: number): boolean {
  const ids = segments.map((s) => s.product);
  if (!ids.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && (n <= count || n === 6))) return false;
  const blocks = ids.filter((id, i) => i === 0 || id !== ids[i - 1]);
  return blocks.join(',') === [0, ...Array.from({ length: count }, (_, i) => i + 1), 6].join(',');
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

/** Task-42: exported so the social-caption writer (publisher/captions.ts) can
 *  reuse the PROVEN production chain — Gemini (header auth, live model list)
 *  → Pollinations keyless fallback. The older ?key=-query Gemini call in
 *  captions.ts never got a text back in prod; this one does. */
export async function chatText(system: string, user: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + Math.max(timeoutMs, 48000);
  lastAiErrors.length = 0;

  // 1) Gemini — Task-47 BACKUP BRAIN: every saved Gemini key (main + the
  //    4 extra Google accounts) in turn — a quota wall on one account hands
  //    the same call to the next account.
  const keys = await geminiKeyPool();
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
    if (Date.now() > deadline) break;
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
import { isProductFreshNew } from '../monitor';

// ── Real product facts only (Task-11: never invent) ─────────────────────────

function facts(products: Product[]): string {
  return products
    .map((p, i) => {
      const bits = [`#${i + 1}: ${p.name}`];
      if (isProductFreshNew(p)) {
        const listed = (p.listedAt ?? p.firstDetectedAt ?? '').slice(0, 10);
        bits.push(`NEWLY LISTED ON MACHIAVELLI${listed ? ` (${listed})` : ''}`);
      }
      if (p.price?.value) bits.push(`price ${p.price.value}${p.price.currency ? ' ' + p.price.currency : ''}`);
      if (p.rating) bits.push(`★ ${p.rating}`);
      (p.highlights ?? []).slice(0, 2).forEach((h) => bits.push(`highlight: ${h}`));
      if (p.category) bits.push(`category: ${p.category}`);
      return bits.join(' | ');
    })
    .join('\n');
}

// ── The retention prompt (the owner's brief, engineered) ────────────────────

const SYSTEM = `You are India's #1 short-form video SCRIPTWRITER for 58-second YouTube Shorts (9:16). The voice is FAST, punchy, confident — like a stylish friend with taste, never a salesman reading specs.

THE GOLDEN RULE — SELL THE DREAM, NOT THE PRODUCT:
"Log products nahi — style, status, profit, life kharidte hain." Nobody buys a phone, shirt, serum, belt or watch out of NEED. They buy who they BECOME with it. So every line sells the OUTCOME: the status, the vibe, the confidence, the head-turns, the glow, the flex, the comfort that changes their day. Specs are only the PROOF that makes the dream believable.

STRUCTURE (fast cuts, no dead air):
- 0-4s: stop-the-scroll hook about STATUS/transformation ("gym me entry maarni hai", "glow game", "level up"), never about the products' features.
- Then EVERY listed product in the EXACT order given (product 1 first!), and START each product block with a clear spoken hand-off line the LISTENER hears (e.g. "Ab baari hai…", "Dusra number pe…", "Aur last me…") so they always know which product is being shown. EACH product gets EXACTLY 3 lines (EQUAL time for all — never more for one and fewer for another): (1) the DREAM line = what it does for their image/life/status; (2) the LIFESTYLE line = where/how it upgrades their day; (3) the PROOF line = price + rating + at most ONE spec, the excuse to buy. Tag every segment with its product number (1..N).
- Close = payoff + CTA: the dream is one click away.
- When a product is marked "NEWLY LISTED ON MACHIAVELLI", briefly highlight that it just dropped fresh on the store ("abhi-abhi Machiavelli pe list hua hai!" / "fresh arrival!").
- The voice speaks at a NORMAL human pace (like a friend talking — NOT rushed, NOT slow). So write SHORT SPOKEN lines (6-9 words): 12-13 lines, TOTAL ~95-105 words — COUNT THEM; this is a HARD limit. The video will follow the voice length.

LANGUAGE: natural conversational HINGLISH (Hindi + English in Latin letters — how Indian creators talk), unless told English.
FACT RULE: use ONLY the real product facts provided (price/rating/highlights). NEVER invent numbers, discounts, warranty, or health claims.

Output STRICT JSON only, no prose:
{"segments":[{"t":"0-3","line":"...","beat":"hook|loop|tease|proof|escalate|cta","direction":"...","product":0}],"donts":["..."]} — Output the segments in FIVE BLOCKS, strictly in this order: (A) intro lines tagged product:0; (B) product 1's lines tagged product:1; (C) product 2's lines tagged product:2; (D) product 3's lines tagged product:3; (E) closing lines tagged product:6. NEVER mix blocks — every line of product N's block is tagged N. t windows ~2-4s each covering 0-58s. NEVER say "link in description", "link neeche", "bio me" or any link talk (the video uploads to YouTube as-is) — CTA is "Machiavelli se grab karo / order karo" style. Mention products STRICTLY in the order given (product 1 first).`;

function templateHookScript(products: Product[], siteName: string, language: 'en' | 'hi'): HookScript {
  // Task-31/32: SELL THE DREAM (style/status/profit), EQUAL lines per product,
  // fast spoken pace. Timing is recomputed on the 58s grid. No link-CTA talk.
  const priceOf = (p?: Product) => (p?.price?.value ? `${p.price.value}` : '');
  const proofOf = (p: Product) => {
    const bits: string[] = [];
    if (priceOf(p)) bits.push(`sirf ${priceOf(p)} me`);
    if (p.rating) bits.push(`${p.rating} star rating`);
    const hl = (p.highlights ?? [])[0];
    if (hl) bits.push(hl.toLowerCase());
    return bits.length ? `${bits.join(', ')} — proof khud dekh lo.` : 'quality khud bol degi — proof khud dekh lo.';
  };
  const dreamOf = (p: Product, i: number): string => {
    const cat = (p.category ?? '').toLowerCase();
    const name = p.name.split(/\s+/).slice(0, 3).join(' ');
    const dream =
      /fashion|shirt|t-?shirt|apparel|jeans|shoes|watch/.test(cat) ? `Style upgrade alert — ye pehn ke entry maaro, log poochenge kahan se liya.`
      : /beauty|skin|serum|cosmetic|makeup|tint|lotion/.test(cat) ? `Glow game next level — confidence jo chehre pe dikhe.`
      : /sport|gym|protein|fitness|whey/.test(cat) ? `Gym flex material — mehnat dikhe, result bhi.`
      : /fragrance|perfume|scent/.test(cat) ? `Signature scent — room me aapki presence yaad rahe.`
      : /health|care|support|massager|monitor|device/.test(cat) ? `Comfort jo aapki daily life badal de — care ka level up.`
      : `Level-up pick — iska vibe aapki personality se match karega.`;
    return `#${i + 1}: ${name} — ${dream}`;
  };
  const segments: HookSegment[] =
    language === 'hi'
      ? [
          { t: '0-3', line: `Ruko! Ye ${Math.min(3, products.length)} cheezein aapki vibe badal dengi.`, beat: 'hook', direction: 'urgent, confident', product: 0 },
          { t: '3-5', line: 'Status wali feeling — budget me. Dekhte jao.', beat: 'loop', direction: 'punchy', product: 0 },
          ...products.slice(0, 3).flatMap((p, i) => [
            { t: '', line: dreamOf(p, i), beat: 'tease', direction: 'punchy, aspirational', product: i + 1 },
            { t: '', line: proofOf(p), beat: 'proof', direction: 'fast, confident', product: i + 1 },
          ]),
          { t: '', line: 'Bas ek click door hai ye feeling…', beat: 'escalate', direction: 'build-up', product: 6 },
          { t: '', line: `${siteName} pe jao aur abhi grab karo!`, beat: 'cta', direction: 'punchy payoff', product: 6 },
        ]
      : [
          { t: '0-3', line: `Stop! These ${Math.min(3, products.length)} picks will change your vibe.`, beat: 'hook', direction: 'urgent, confident', product: 0 },
          { t: '3-5', line: 'Status-level feeling, budget price. Watch this.', beat: 'loop', direction: 'punchy', product: 0 },
          ...products.slice(0, 3).flatMap((p, i) => [
            { t: '', line: `#${i + 1}: ${p.name.split(/\s+/).slice(0, 3).join(' ')} — this is the upgrade your look deserves.`, beat: 'tease', direction: 'punchy, aspirational', product: i + 1 },
            { t: '', line: proofOf(p), beat: 'proof', direction: 'fast, confident', product: i + 1 },
          ]),
          { t: '', line: 'One click away from this feeling…', beat: 'escalate', direction: 'build-up', product: 6 },
          { t: '', line: `${siteName} — grab yours now!`, beat: 'cta', direction: 'punchy payoff', product: 6 },
        ];
  const grid = segmentTimeline(segments as unknown as ScriptLine[]);
  const timed = segments.map((seg, i) => ({
    ...seg,
    t: `${Math.round(grid[i]?.start ?? 0)}-${Math.round(grid[i]?.end ?? 0)}`,
  }));
  return {
    full: timed.map((s) => s.line).join(' '),
    segments: timed,
    donts: ['no fake discounts or warranties', 'no medical claims', 'no filler intros', 'no spec-dumps — sell the feeling, prove with one fact'],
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
  const dur = opts.durationSec ?? 58; // Task-31: 59s was right; 1+ min rejected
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
      const trimmed = enforceWordBudget(segments);
      if (hasOrderedProductBlocks(trimmed, products.length)) return {
        full: trimmed.map((s) => s.line.trim()).join(' '),
        segments: trimmed,
        donts: parsed?.donts ?? [],
        language,
        source: 'ai',
      };
      lastAiErrors.push('AI product tags missing or out of order; used safe template');
    } else lastAiErrors.push('AI reply had <3 segments');
  } catch (err) {
    lastAiErrors.push(`ai: ${((err as Error)?.message ?? String(err)).slice(0, 200)}`);
  }
  {
      const t = templateHookScript(products, siteName, language);
      const segments = enforceWordBudget(t.segments);
      return { ...t, full: segments.map((s) => s.line.trim()).join(' '), segments, aiNote: lastAiErrors.join(' | ') };
    }
}
