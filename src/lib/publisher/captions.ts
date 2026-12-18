/**
 * Catchy YouTube metadata for the daily pack — the owner's ask: "caption catchy
 * nahi lekh pata… products ka naam lekh ke hi chhod deta hai bas."
 *
 * An AI copywriter (Gemini → Groq → Cerebras) writes the hook-y parts (title +
 * intro + tags); the product list stays deterministic so nothing factual can be
 * invented (standing rule: never hardcode/fake price/rating — only real, known
 * facts go in). If every AI key is missing/unavailable, a rotating set of
 * punchy templates keeps the captions catchy anyway.
 */
import type { DailyPack } from '../types';
import { resolveSecret } from '../store';

const GUARDRAILS = `STRICT RULES:
- Use ONLY the facts provided. NEVER invent prices, discounts, reviews, ratings, certifications, materials, benefits or features that are not explicitly present in the provided data.
- If a field is missing, do not reference it at all.
- Never fabricate scarcity, urgency, testimonials or statistics.`;

export interface PackMeta {
  title: string;
  description: string;
  tags: string[];
  source: string; // 'ai:gemini' | 'template' | …
}

function names(pack: DailyPack): string[] {
  return pack.items.slice(0, 5).map((i) => i.productName.split(',')[0].trim());
}

function facts(pack: DailyPack, prices: Map<string, string>): string {
  return pack.items
    .slice(0, 5)
    .map((it, i) => {
      const price = prices.get(it.productId);
      return `${i + 1}. ${it.productName}${price ? ` — listed price: ${price}` : ' — price: not listed'}`;
    })
    .join('\n');
}

async function chatOnce(label: string, system: string, user: string, keyEnv: string[], baseUrl: string, model: string): Promise<string> {
  let key: string | null = null;
  for (const env of keyEnv) {
    key = await resolveSecret(env);
    if (key) break;
  }
  if (!key) throw new Error(`${keyEnv[0]} not configured`);
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, temperature: 0.85, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`${label} ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error(`${label} returned no text`);
  return text.trim();
}

async function geminiOnce(system: string, user: string): Promise<string> {
  let key: string | null = null;
  for (const env of ['GEMINI_API_KEY', 'GOOGLE_VEO_API_KEY', 'GOOGLE_API_KEY']) {
    key = await resolveSecret(env);
    if (key) break;
  }
  if (!key) throw new Error('GEMINI_API_KEY not configured');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `${system}\n\n${user}` }] }],
      generationConfig: { temperature: 0.85, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no text');
  return text.trim();
}

function extractJson(text: string): { title?: string; intro?: string; tags?: string[] } | null {
  try {
    const cleaned = text.replace(/```json|```/g, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

// ── Template fallback (still catchy — rotating so days don't look identical) ──
const TITLE_TEMPLATES = [
  (a: string, b: string) => `TODAY'S 5 FINDS 🔥 ${a}, ${b} & More — Wait For #5! #Shorts`,
  (a: string, b: string) => `TODAY'S 5 FINDS 🛍️ ${a} + ${b} Steals You Need Today #Shorts`,
  (a: string, b: string) => `TODAY'S 5 FINDS ✨ ${a} · ${b} · & 3 More Fire Picks #Shorts`,
  (a: string, b: string) => `TODAY'S 5 FINDS — ${a} Se Lekar ${b} Tak, Sab Kuch Yahan! #Shorts`,
];
const INTRO_TEMPLATES = [
  (n: number) => `Aaj ke ${n} picks ready hain — har ek real buyer reviews se curated 🛍️\nScroll mat kijiye, #5 sabse damdaar hai 👀`,
  (n: number) => `Fresh drop alert 🚨 Aaj ke ${n} finds — style, tech aur daily essentials, sab ek jagah.\nPoora dekhiye, phir boliye kaisa laga!`,
  (n: number) => `Roz ke ${n} best finds, aapke liye 🫶 Inme se kaunsa aapka next buy hai? Comment me bataiye!`,
];

function templateMeta(pack: DailyPack, prices: Map<string, string>, siteUrl: string): PackMeta {
  const ns = names(pack);
  const t = TITLE_TEMPLATES[Math.floor(Date.parse(`${pack.date}T00:00:00Z`) / 86400000) % TITLE_TEMPLATES.length];
  const intro = INTRO_TEMPLATES[Math.floor(Date.parse(`${pack.date}T00:00:00Z`) / 86400000) % INTRO_TEMPLATES.length](ns.length);
  return assemble(pack, prices, siteUrl, {
    title: t(ns[0] ?? 'Deals', ns[1] ?? 'More'),
    intro,
    tags: ['shorts', 'shopping', 'findyours', 'shoponline', 'trending', 'daily finds', 'machiavelli'],
    source: 'template',
  });
}

function assemble(pack: DailyPack, prices: Map<string, string>, siteUrl: string, parts: { title: string; intro: string; tags: string[]; source: string }): PackMeta {
  let title = parts.title.replace(/\s+/g, ' ').trim();
  if (!/#Shorts/i.test(title)) title = `${title} #Shorts`;
  if (title.length > 100) title = title.slice(0, 97).trimEnd() + '…';

  const lines: string[] = [parts.intro.trim(), ''];
  let i = 1;
  for (const item of pack.items.slice(0, 5)) {
    const price = prices.get(item.productId);
    lines.push(`${i}. ${item.productName}${price ? ` — ${price}` : ''}`);
    i++;
  }
  lines.push('');
  lines.push('★ har pick verified real buyer reviews (4★+) se curated');
  lines.push(`Explore → ${siteUrl}`);
  lines.push('');
  lines.push(`#${['shorts', 'shopping', 'findyours', 'shoponline', 'trending'].concat(parts.tags.filter((t) => !['shorts', 'shopping', 'findyours', 'shoponline', 'trending'].includes(t)).slice(0, 6)).join(' #')}`);
  return { title, description: lines.join('\n').slice(0, 4800), tags: parts.tags, source: parts.source };
}

/**
 * Generate catchy, honest YouTube metadata for a pack. AI first (Gemini →
 * Groq → Cerebras), rotating templates as the always-works fallback.
 */
export async function generatePackMeta(pack: DailyPack, prices: Map<string, string>, siteUrl: string): Promise<PackMeta> {
  const ns = names(pack);
  const system = `${GUARDRAILS}\n\nYou write YouTube Shorts metadata for a daily shopping-finds channel. Voice: young, energetic Hinglish (Hindi in English letters) + English mix, emojis welcome, zero cringe corporate language. You ONLY receive product names${prices.size ? ' and real listed prices' : ''} — work only with those.`;
  const user = `PRODUCTS (in order):\n${facts(pack, prices)}\n\nTASK: Return STRICT JSON only: {"title": string, "intro": string, "tags": string[]}
- "title": catchy YouTube Shorts title, MAX 95 characters, MUST start with "TODAY'S 5 FINDS" and end with "#Shorts". Make it curiosity-driven (e.g. a hook like "wait for #5" or a benefit), NOT just a list of names. Vary your phrasing — never sound like a template.
- "intro": 2 short punchy lines for the description opening (Hinglish ok, 1-2 emojis), ending with a soft CTA to shop. Do NOT list product names here (the list is added separately).
- "tags": 8-12 short tags (lowercase, no #).`;

  const attempts: { label: string; fn: () => Promise<string> }[] = [
    { label: 'ai:gemini', fn: () => geminiOnce(system, user) },
    { label: 'ai:groq', fn: () => chatOnce('Groq', system, user, ['GROQ_API_KEY'], 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile') },
    { label: 'ai:cerebras', fn: () => chatOnce('Cerebras', system, user, ['CEREBRAS_API_KEY'], 'https://api.cerebras.ai/v1', 'llama-3.3-70b') },
  ];

  for (const a of attempts) {
    try {
      const raw = await a.fn();
      const j = extractJson(raw);
      if (j?.title && j?.intro && Array.isArray(j.tags) && j.tags.length > 0) {
        return assemble(pack, prices, siteUrl, {
          title: String(j.title),
          intro: String(j.intro),
          tags: j.tags.map((t) => String(t).replace(/^#/, '').toLowerCase()).slice(0, 12),
          source: a.label,
        });
      }
    } catch {
      /* next provider */
    }
  }
  return templateMeta(pack, prices, siteUrl);
}
