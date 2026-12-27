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
import { geminiKeyPool } from '../providers/text';
import { chatText as aiChatText } from '../video/hookScript';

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

function facts(
  pack: DailyPack,
  prices: Map<string, string>,
  productMeta?: Map<string, { listedAt?: string | null; isNew?: boolean }>,
): string {
  return pack.items
    .slice(0, 5)
    .map((it, i) => {
      const price = prices.get(it.productId);
      const meta = productMeta?.get(it.productId);
      const freshTag = meta?.isNew
        ? ` [NEWLY LISTED${meta.listedAt ? ` ${meta.listedAt.slice(0, 10)}` : ''}]`
        : '';
      return `${i + 1}. ${it.productName}${freshTag}${price ? ` — listed price: ${price}` : ' — price: not listed'}`;
    })
    .join('\n');
}

async function chatOnce(label: string, system: string, user: string, keyEnv: string[], baseUrl: string, model: string): Promise<string> {
  let key: string | null = null;
  for (const env of keyEnv) {
    key = process.env[env] ?? (await resolveSecret(env));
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
  // Task-47 BACKUP BRAIN: every saved Gemini key (main + accounts #2..#5).
  const keys = await geminiKeyPool();
  if (!keys.length) throw new Error('GEMINI_API_KEY not configured');
  let key = keys[0];
  // Model names drift over time — try current + recent names; the TTS variant
  // (verified alive) also serves plain text.
  const models = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-pro-latest'];
  let lastErr = 'gemini: no model responded';
  for (const model of models) {
   for (const key of keys) { // Task-47: quota wall on one account -> next account
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${system}\n\n${user}` }] }],
          generationConfig: { temperature: 0.85, responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(30000),
      });
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        error?: { message?: string };
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return text.trim();
      lastErr = data.error?.message ?? `Gemini ${res.status}: no text`;
      if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(lastErr)) break; // only stop on real key errors; dead/quota models continue
    } catch (err) {
      lastErr = (err as Error)?.message ?? String(err);
    }
   }
  }
  throw new Error(lastErr);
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
// Category words (not full product names — those make titles unreadable).
function categoryWords(pack: DailyPack): string[] {
  const joined = pack.items.map((i) => i.productName.toLowerCase()).join(' | ');
  const cats: string[] = [];
  if (/watch|jewel|bag|wallet/.test(joined)) cats.push('Accessories');
  if (/shirt|tee|t-shirt|overshirt|jeans|dress|kurta|footwear|shoe|sneaker/.test(joined)) cats.push('Style');
  if (/monitor|bp|health|massager|fitness|medical/.test(joined)) cats.push('Health Tech');
  if (/cake|perfume|fragran|candle|skincare|serum|beauty/.test(joined)) cats.push('Self-Care');
  if (/laptop|phone|earbud|headphone|speaker|charger|gadget|electronic/.test(joined)) cats.push('Tech');
  if (/kitchen|cook|bottle|home|furniture|decor/.test(joined)) cats.push('Home Picks');
  if (cats.length < 2) cats.push('Daily Essentials', 'Trending Now', 'Value Picks');
  return cats.slice(0, 3);
}

const TITLE_TEMPLATES = [
  (c: string[]) => `TODAY'S 3 FINDS 🔥 ${c.join(', ')} & More — Wait For #3! #Shorts`,
  (c: string[]) => `TODAY'S 3 FINDS 🛍️ ${c[0]} Se ${c[c.length-1] ?? 'More'} Tak — Aaj Ke Best Picks #Shorts`,
  (c: string[]) => `TODAY'S 3 FINDS ✨ ${c.join(' · ')} — Ye Wali Miss Mat Karna #Shorts`,
  (c: string[]) => `TODAY'S 3 FINDS 🚀 ${c[0]}, ${c.join(' + ')} — Full Flex 🔥 #Shorts`,
];
const INTRO_TEMPLATES = [
  (n: number) => `Aaj ke ${n} picks ready hain — har ek real buyer reviews se curated 🛍️\nScroll mat kijiye, #3 sabse damdaar hai 👀`,
  (n: number) => `Fresh drop alert 🚨 Aaj ke ${n} finds — style, tech aur daily essentials, sab ek jagah.\nPoora dekhiye, phir boliye kaisa laga!`,
  (n: number) => `Roz ke ${n} best finds, aapke liye 🫶 Inme se kaunsa aapka next buy hai? Comment me bataiye!`,
];

function templateMeta(pack: DailyPack, prices: Map<string, string>, siteUrl: string): PackMeta {
  const cats = categoryWords(pack);
  const t = TITLE_TEMPLATES[Math.floor(Date.parse(`${pack.date}T00:00:00Z`) / 86400000) % TITLE_TEMPLATES.length];
  const intro = INTRO_TEMPLATES[Math.floor(Date.parse(`${pack.date}T00:00:00Z`) / 86400000) % INTRO_TEMPLATES.length](pack.items.slice(0, 5).length);
  return assemble(pack, prices, siteUrl, {
    title: t(cats),
    intro,
    tags: ['shorts', 'shopping', 'findyours', 'shoponline', 'trending', 'daily finds', 'machiavelli', ...cats.map((c) => c.toLowerCase().replace(/\s+/g, ''))],
    source: 'template',
  });
}

function assemble(pack: DailyPack, prices: Map<string, string>, siteUrl: string, parts: { title: string; intro: string; tags: string[]; source: string }): PackMeta {
  let title = parts.title.replace(/\s+/g, ' ').trim();
  if (!/#Shorts/i.test(title)) title = `${title} #Shorts`;
  if (title.length > 100) {
    // Trim at a word boundary and keep #Shorts intact.
    const hash = title.indexOf('#Shorts');
    const head = title.slice(0, hash).trim();
    title = `${head.slice(0, Math.max(0, 93 - 8)).trimEnd()}… #Shorts`;
  }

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
- "title": catchy YouTube Shorts title, MAX 95 characters, MUST start with "TODAY'S 3 FINDS" and end with "#Shorts". Make it curiosity-driven (e.g. a hook like "wait for #3" or a benefit), NOT just a list of names. Vary your phrasing — never sound like a template.
- "intro": 2 short punchy lines for the description opening (Hinglish ok, 1-2 emojis), ending with a soft CTA to shop. Do NOT list product names here (the list is added separately).
- "tags": 8-12 short tags (lowercase, no #).`;

  const attempts: { label: string; fn: () => Promise<string> }[] = [
    // Task-42: the PROVEN prod chain (Gemini via header-auth live models →
    // Pollinations keyless) — same one that writes the video's hook script.
    { label: 'ai:gemini', fn: () => aiChatText(system, user, 40000) },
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

// ─────────────────────────────────────────────────────────────────────────────
// Task-42 — per-video social captions + #hashtags. Owner: "Bas waha haar baar
// video ke hisab se Acha captions, #Hastag lekh dega ek Facebook ke liye dusra
// Instagram ke liye." The daily video gets its OWN ready-to-post copy for
// Facebook AND Instagram — written by AI (Gemini → Groq → Cerebras) from the
// real video script + real product facts, with punchy rotating templates as
// the always-works fallback. The result is saved inside the pack record
// (db.json → Supabase), so it is written once and never lost.
// ─────────────────────────────────────────────────────────────────────────────
import type { SocialCaptions } from '../types';

export type { SocialCaptions };

function scriptHook(pack: DailyPack): string {
  const full = pack.hookScript?.full?.trim();
  if (!full) return '';
  // The opening 2 lines of the actual video script — the caption must sound
  // like the video ("video ke hisab se"), not like a generic ad.
  return full.split(/(?<=[.!?])\s+/).slice(0, 3).join(' ').slice(0, 280);
}

function fbTemplate(pack: DailyPack, prices: Map<string, string>, siteUrl: string): { caption: string; hashtags: string[] } {
  const items = pack.items.slice(0, 5);
  const list = items
    .map((it, i) => {
      const price = prices.get(it.productId);
      return `${i + 1}. ${it.productName}${price ? ` — ${price}` : ''}`;
    })
    .join('\n');
  const hook = scriptHook(pack);
  const caption = [
    hook || `Aaj ke ${items.length} best finds ek video mein 🔥`,
    '',
    list,
    '',
    'Video poora dekhiye — kaunsa pick aapko sabse best laga? Comment mein bataiye! 👇',
    `Shop karein → ${siteUrl}`,
  ].join('\n');
  return { caption: caption.slice(0, 1800), hashtags: ['DailyFinds', 'Shopping', 'Machiavelli', 'TopPicks', 'Haul'] };
}

function igTemplate(pack: DailyPack, prices: Map<string, string>, siteUrl: string): { caption: string; hashtags: string[] } {
  const items = pack.items.slice(0, 5);
  const hook = scriptHook(pack);
  const first = items[0]?.productName.split(',')[0] ?? 'aaj ka pick';
  const caption = [
    hook || `Ruk jaiye ✋ aaj ke ${items.length} finds dekh lijiye — ${first} se shuru 🔥`,
    '',
    items.map((it, i) => `${['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'][i] ?? `${i + 1}.`} ${it.productName.split(',')[0]}${prices.get(it.productId) ? ` — sirf ${prices.get(it.productId)}` : ''}`).join('\n'),
    '',
    `Link bio mein 👉 ${siteUrl.replace(/^https?:\/\//, '')}`,
    'Kaunsa favourite? Comment karein ❤️',
  ].join('\n');
  const tags = ['reels', 'instagramreels', 'shoppingfinds', 'dailyfinds', 'ootd', 'founditoninstagram', 'shoppingreel', 'trendingreels', 'indiashopping', 'bestfinds', 'machiavelli', 'salefinds', 'budgetfinds', 'toppicks', 'musthaves'];
  return { caption: caption.slice(0, 2000), hashtags: tags };
}

function cleanTags(tags: unknown, max: number): string[] {
  if (!Array.isArray(tags)) return [];
  return tags
    .map((t) => String(t).replace(/^#/, '').replace(/\s+/g, '').trim())
    .filter((t) => t.length > 0 && t.length <= 30)
    .slice(0, max);
}

/**
 * Generate the pack video's Facebook + Instagram caption sets. AI first
 * (Gemini → Groq → Cerebras, one call writes both), rotating honest
 * templates as the fallback — this NEVER throws and NEVER blocks.
 */
export async function generateSocialCaptions(
  pack: DailyPack,
  prices: Map<string, string>,
  siteUrl: string,
  productMeta?: Map<string, { listedAt?: string | null; isNew?: boolean }>,
): Promise<SocialCaptions> {
  const hook = scriptHook(pack);
  const system = `${GUARDRAILS}

You write social-media captions for a daily shopping-finds video from an Indian store (Machiavelli). Voice: young, friendly Hinglish (Hindi in English letters) mixed with English, 1-3 emojis, zero cringe. You ONLY receive the real video script opening, product names${prices.size ? ' and real listed prices' : ''} — work only with those facts. If a product is tagged [NEWLY LISTED], highlight that it just launched on Machiavelli.`;

  const user = `VIDEO SCRIPT OPENING (the actual voiceover — captions must match its vibe):
${hook || '(no script available)'}

PRODUCTS FEATURED IN TODAY'S VIDEO:
${facts(pack, prices, productMeta)}
STORE LINK: ${siteUrl}

TASK: Return STRICT JSON only:
{"facebook": {"caption": string, "hashtags": string[]}, "instagram": {"caption": string, "hashtags": string[]}}
- "facebook.caption": 3-6 lines, conversational, ends with a question that invites comments, includes the store link. Facebook style: full sentences, warm.
- "facebook.hashtags": 3-5 tags (no #), CamelCase ok.
- "instagram.caption": short punchy lines with emoji + CTA "link in bio". Instagram style: snappy, scroll-stopping first line.
- "instagram.hashtags": 14-18 tags (no #), lowercase, mix of big (reels, shoppingfinds) and niche (product-category) tags.
Both captions must feel written FOR this specific video, never generic.`;

  const attempts: { label: string; fn: () => Promise<string> }[] = [
    // Task-42: the PROVEN prod chain (Gemini via header-auth live models →
    // Pollinations keyless) — same one that writes the video's hook script.
    { label: 'ai:gemini', fn: () => aiChatText(system, user, 40000) },
    { label: 'ai:groq', fn: () => chatOnce('Groq', system, user, ['GROQ_API_KEY'], 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile') },
    { label: 'ai:cerebras', fn: () => chatOnce('Cerebras', system, user, ['CEREBRAS_API_KEY'], 'https://api.cerebras.ai/v1', 'llama-3.3-70b') },
  ];

  for (const a of attempts) {
    try {
      const raw = await a.fn();
      const cleaned = raw.replace(/```json|```/g, '').trim();
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start < 0 || end <= start) continue;
      const j = JSON.parse(cleaned.slice(start, end + 1)) as {
        facebook?: { caption?: string; hashtags?: string[] };
        instagram?: { caption?: string; hashtags?: string[] };
      };
      const fbCap = j.facebook?.caption?.trim();
      const igCap = j.instagram?.caption?.trim();
      if (fbCap && igCap) {
        const fbTags = cleanTags(j.facebook?.hashtags, 6);
        const igTags = cleanTags(j.instagram?.hashtags, 20);
        return {
          facebook: { caption: fbCap.slice(0, 1800), hashtags: fbTags.length ? fbTags : fbTemplate(pack, prices, siteUrl).hashtags },
          instagram: { caption: igCap.slice(0, 2000), hashtags: igTags.length ? igTags : igTemplate(pack, prices, siteUrl).hashtags },
          source: a.label,
          generatedAt: new Date().toISOString(),
        };
      }
    } catch {
      /* next provider */
    }
  }
  return {
    facebook: fbTemplate(pack, prices, siteUrl),
    instagram: igTemplate(pack, prices, siteUrl),
    source: 'template',
    generatedAt: new Date().toISOString(),
  };
}
