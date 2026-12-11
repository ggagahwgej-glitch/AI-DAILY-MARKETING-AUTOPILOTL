import type { Product } from '../types';
import { resolveSecret } from '../store';
import type { ProviderInfo } from '../types';
import { providerInfo } from './registry';

// ─────────────────────────────────────────────────────────────────────────────
// Text-generation providers. Every prompt hard-forbids invented claims.
// ─────────────────────────────────────────────────────────────────────────────

export function productFacts(p: Product): string {
  const lines = [
    `PRODUCT NAME: ${p.name}`,
    `PRODUCT URL: ${p.url}`,
    p.brand ? `BRAND: ${p.brand}` : null,
    p.category ? `CATEGORY: ${p.category}` : null,
    p.price ? `PRICE (as listed on website): ${p.price.value}${p.price.currency ? ' ' + p.price.currency : ''}` : 'PRICE: not listed',
    p.description ? `DESCRIPTION (verbatim from website): ${p.description}` : 'DESCRIPTION: not listed',
    p.highlights.length ? `HIGHLIGHTS (verbatim from website): ${p.highlights.join(' | ')}` : 'HIGHLIGHTS: not listed',
    p.availability ? `AVAILABILITY: ${p.availability}` : null,
    `MISSING/UNAVAILABLE FIELDS: ${p.missing.length ? p.missing.join(', ') : 'none'}`,
  ].filter(Boolean);
  return lines.join('\n');
}

const GUARDRAILS = `STRICT RULES:
- Use ONLY the facts provided. NEVER invent prices, discounts, reviews, ratings, certifications, materials, benefits or features that are not explicitly present in the provided data.
- If a field is missing, do not reference it at all.
- Never fabricate scarcity, urgency, testimonials or statistics.
- Direct all attention to the product URL provided.`;

export interface TextGenInput {
  product: Product;
  task: string;
  siteName: string;
  ctaUrl: string;
  tone: string;
}

export async function geminiText(input: TextGenInput): Promise<string> {
  const key = (await resolveSecret('GEMINI_API_KEY')) ?? (await resolveSecret('GOOGLE_VEO_API_KEY'));
  if (!key) throw new Error('GEMINI_API_KEY not configured');
  const prompt = `${GUARDRAILS}\n\nWEBSITE NAME: ${input.siteName}\nCTA LINK: ${input.ctaUrl}\nTONE: ${input.tone}\n\n${productFacts(input.product)}\n\nTASK: ${input.task}`;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Gemini API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no text');
  return text.trim();
}

export async function openaiText(input: TextGenInput): Promise<string> {
  const key = await resolveSecret('OPENAI_API_KEY');
  if (!key) throw new Error('OPENAI_API_KEY not configured');
  const base = (await resolveSecret('OPENAI_BASE_URL')) ?? 'https://api.openai.com/v1';
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.7,
      messages: [
        { role: 'system', content: GUARDRAILS },
        {
          role: 'user',
          content: `WEBSITE NAME: ${input.siteName}\nCTA LINK: ${input.ctaUrl}\nTONE: ${input.tone}\n\n${productFacts(input.product)}\n\nTASK: ${input.task}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`OpenAI API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('OpenAI returned no text');
  return text.trim();
}

// ── OpenAI-compatible chat providers (Groq / Cerebras / OpenRouter / HF) ─────
// Each has a genuine free tier; every call is key-gated and honest on failure.

async function openaiCompatText(
  input: TextGenInput,
  opts: { label: string; baseUrl: string; model: string; keyEnv: string; extraHeaders?: Record<string, string> },
): Promise<string> {
  const key = await resolveSecret(opts.keyEnv);
  if (!key) throw new Error(`${opts.keyEnv} not configured`);
  const res = await fetch(`${opts.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
      ...(opts.extraHeaders ?? {}),
    },
    body: JSON.stringify({
      model: opts.model,
      temperature: 0.7,
      messages: [
        { role: 'system', content: GUARDRAILS },
        {
          role: 'user',
          content: `WEBSITE NAME: ${input.siteName}\nCTA LINK: ${input.ctaUrl}\nTONE: ${input.tone}\n\n${productFacts(input.product)}\n\nTASK: ${input.task}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`${opts.label} API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error(`${opts.label} returned no text`);
  return text.trim();
}

export function groqText(input: TextGenInput): Promise<string> {
  return openaiCompatText(input, {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    keyEnv: 'GROQ_API_KEY',
  });
}

export function cerebrasText(input: TextGenInput): Promise<string> {
  return openaiCompatText(input, {
    label: 'Cerebras',
    baseUrl: 'https://api.cerebras.ai/v1',
    model: 'llama-3.3-70b',
    keyEnv: 'CEREBRAS_API_KEY',
  });
}

export function openrouterText(input: TextGenInput): Promise<string> {
  return openaiCompatText(input, {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    keyEnv: 'OPENROUTER_API_KEY',
    extraHeaders: { 'HTTP-Referer': 'https://ai-daily-marketing-autopilot', 'X-Title': 'AI Daily Marketing Autopilot' },
  });
}

export function hfText(input: TextGenInput): Promise<string> {
  return openaiCompatText(input, {
    label: 'Hugging Face',
    baseUrl: 'https://router.huggingface.co/v1',
    model: 'meta-llama/Llama-3.3-70B-Instruct',
    keyEnv: 'HF_API_KEY',
  });
}

export function githubModelsText(input: TextGenInput): Promise<string> {
  return openaiCompatText(input, {
    label: 'GitHub Models',
    baseUrl: 'https://models.inference.ai.azure.com/v1',
    model: 'Llama-3.3-70B-Instruct',
    keyEnv: 'GITHUB_TOKEN',
  });
}

export function mistralText(input: TextGenInput): Promise<string> {
  return openaiCompatText(input, {
    label: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    model: 'mistral-small-latest',
    keyEnv: 'MISTRAL_API_KEY',
  });
}

export function sambanovaText(input: TextGenInput): Promise<string> {
  return openaiCompatText(input, {
    label: 'SambaNova',
    baseUrl: 'https://api.sambanova.ai/v1',
    model: 'Meta-Llama-3.3-70B-Instruct',
    keyEnv: 'SAMBANOVA_API_KEY',
  });
}

/** Pollinations — free OpenAI-compatible text API, NO key needed. */
export async function pollinationsText(input: TextGenInput): Promise<string> {
  const res = await fetch('https://text.pollinations.ai/openai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openai',
      temperature: 0.7,
      messages: [
        { role: 'system', content: GUARDRAILS },
        {
          role: 'user',
          content: `WEBSITE NAME: ${input.siteName}\nCTA LINK: ${input.ctaUrl}\nTONE: ${input.tone}\n\n${productFacts(input.product)}\n\nTASK: ${input.task}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`Pollinations API error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('Pollinations returned no text');
  return text.trim();
}

/** All text providers in fallback order — used by the caption chain. */
export const TEXT_RUNNERS: { id: string; run: (input: TextGenInput) => Promise<string> }[] = [
  { id: 'gemini-text', run: geminiText },
  { id: 'groq-text', run: groqText },
  { id: 'cerebras-text', run: cerebrasText },
  { id: 'openrouter-text', run: openrouterText },
  { id: 'hf-text', run: hfText },
  { id: 'github-models', run: githubModelsText },
  { id: 'mistral-text', run: mistralText },
  { id: 'sambanova-text', run: sambanovaText },
  { id: 'pollinations-text', run: pollinationsText },
  { id: 'openai-text', run: openaiText },
];

export async function textInfo(id: string): Promise<ProviderInfo> {
  const info = providerInfo(id);
  if (!info) throw new Error(`Unknown provider ${id}`);
  return info;
}
