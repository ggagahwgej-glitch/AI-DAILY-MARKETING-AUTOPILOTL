import { readDB, resolveSecret, hashId, recordUsage } from '../store';
import { BRAIN_MODELS, brainModel, type BrainModel, type BrainProvider } from './registry';

// ─────────────────────────────────────────────────────────────────────────────
// Chief Marketing Intelligence Agent — reasoning core.
// brainComplete() runs a structured task against the configured brain chain
// (Gemini → Groq → Cerebras → OpenRouter → HF) and returns parsed JSON.
// Every agent ALSO has a deterministic local planner, so the pipeline never
// depends on the brain being reachable.
// ─────────────────────────────────────────────────────────────────────────────

export interface BrainTask {
  agent: string;
  goal: string;
  context: Record<string, unknown>;
  /** Human-readable description of the JSON object the brain must return */
  schemaHint: string;
  constraints?: string[];
  /** Task kind used to pick the best-suited model ('reasoning' | 'creative' | 'fast') */
  kind?: 'reasoning' | 'creative' | 'fast';
}

export interface BrainResult<T> {
  ok: boolean;
  data: T | null;
  provider: string | null;
  model: string | null;
  attempts: { model: string; ok: boolean; message: string }[];
}

const GUARDRAILS = [
  'You are a specialised agent inside an AI marketing team that promotes products from the user\'s OWN website.',
  'NEVER invent prices, discounts, reviews, ratings, certifications, materials or product features that are not in the provided data.',
  'If data is missing, work around it — do not reference the missing field.',
  'All output must direct attention to the provided website/CTA link.',
  'Respond with ONLY a valid JSON object — no markdown fences, no commentary.',
];

function buildPrompt(task: BrainTask): string {
  return [
    ...GUARDRAILS,
    ...(task.constraints ?? []).map((c) => `CONSTRAINT: ${c}`),
    `AGENT ROLE: ${task.agent}`,
    `GOAL: ${task.goal}`,
    'CONTEXT (verified data):',
    JSON.stringify(task.context, null, 2),
    `OUTPUT: Return ONLY one JSON object with this shape: ${task.schemaHint}`,
  ].join('\n\n');
}

/** Extract a JSON object even if the model wrapped it in prose or fences. */
export function extractJson(text: string): unknown | null {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* continue */
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      /* continue */
    }
  }
  // Balanced-brace scan
  const start = trimmed.indexOf('{');
  if (start >= 0) {
    let depth = 0;
    for (let i = start; i < trimmed.length; i++) {
      if (trimmed[i] === '{') depth++;
      else if (trimmed[i] === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(trimmed.slice(start, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
}

async function callGemini(model: BrainModel, prompt: string): Promise<string> {
  const key = await resolveSecret(model.keyEnv[0]);
  if (!key) throw new Error(`${model.keyEnv[0]} not configured`);
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model.apiModel}:generateContent?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.7, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no text');
  return text;
}

const OPENAI_COMPAT_BASE: Record<Exclude<BrainProvider, 'gemini'>, string> = {
  groq: 'https://api.groq.com/openai/v1',
  cerebras: 'https://api.cerebras.ai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  huggingface: 'https://router.huggingface.co/v1',
  'github-models': 'https://models.inference.ai.azure.com/v1',
  mistral: 'https://api.mistral.ai/v1',
  sambanova: 'https://api.sambanova.ai/v1',
  pollinations: 'https://text.pollinations.ai/openai',
  openai: 'https://api.openai.com/v1',
};

async function callOpenAICompat(model: BrainModel, prompt: string): Promise<string> {
  const keyless = model.keyEnv.length === 0;
  const key = keyless ? null : await resolveSecret(model.keyEnv[0]);
  if (!keyless && !key) throw new Error(`${model.keyEnv[0]} not configured`);
  const compatProvider = model.provider as Exclude<BrainProvider, 'gemini'>;
  const base = model.provider === 'openai' ? ((await resolveSecret('OPENAI_BASE_URL')) ?? OPENAI_COMPAT_BASE.openai) : OPENAI_COMPAT_BASE[compatProvider];
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers['Authorization'] = `Bearer ${key}`;
  if (model.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://ai-daily-marketing-autopilot';
    headers['X-Title'] = 'AI Daily Marketing Autopilot';
  }
  // Pollinations' OpenAI-compatible endpoint IS the /openai URL itself
  const chatUrl = model.provider === 'pollinations' ? base : `${base}/chat/completions`;
  const res = await fetch(chatUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: model.apiModel,
      temperature: 0.7,
      messages: [
        { role: 'system', content: GUARDRAILS.join('\n') },
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`${model.provider} ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error(`${model.provider} returned no text`);
  return text;
}

/** Models eligible under current settings (Strict Free Mode + task kind + user order). */
export async function eligibleModels(kind: BrainTask['kind'] = 'reasoning'): Promise<BrainModel[]> {
  const db = await readDB();
  const settings = db.settings.brain;
  const configured = new Set(settings.modelOrder);
  const all = BRAIN_MODELS.filter((m) => (settings.enabled ? true : false)).filter((m) => {
    if (db.settings.strictFreeMode && m.cost === 'paid') return false;
    return true;
  });
  const sorted = [...all].sort((a, b) => {
    const ai = configured.has(a.id) ? settings.modelOrder.indexOf(a.id) : a.defaultOrder + 100;
    const bi = configured.has(b.id) ? settings.modelOrder.indexOf(b.id) : b.defaultOrder + 100;
    return ai - bi;
  });
  // Prefer models whose strengths match the task kind
  const fit = sorted.filter((m) => m.strengths.includes(kind as never));
  return [...fit, ...sorted.filter((m) => !fit.includes(m))];
}

/**
 * Run a structured task on the brain chain. Throws if no brain model is
 * available — callers (agents) then use their deterministic local planner.
 */
export async function brainComplete<T = Record<string, unknown>>(task: BrainTask): Promise<BrainResult<T>> {
  const db = await readDB();
  const settings = db.settings.brain;
  const attempts: BrainResult<T>['attempts'] = [];

  if (!settings.enabled) {
    return { ok: false, data: null, provider: null, model: null, attempts: [{ model: 'brain', ok: false, message: 'Brain disabled in settings' }] };
  }

  const models = await eligibleModels(task.kind);
  const prompt = buildPrompt(task);
  const chain = settings.autoSwitch ? models : models.slice(0, 1);

  for (const model of chain) {
    // Keyless models (e.g. Pollinations) always proceed; keyed models check first
    let hasKey = model.keyEnv.length === 0;
    for (const env of model.keyEnv) {
      if (await resolveSecret(env)) {
        hasKey = true;
        break;
      }
    }
    if (!hasKey) {
      attempts.push({ model: model.id, ok: false, message: 'Skipped — API key not configured' });
      continue;
    }
    try {
      const raw = model.provider === 'gemini' ? await callGemini(model, prompt) : await callOpenAICompat(model, prompt);
      const parsed = extractJson(raw) as T | null;
      if (!parsed || typeof parsed !== 'object') {
        attempts.push({ model: model.id, ok: false, message: 'Response was not valid JSON' });
        continue;
      }
      await recordUsage(model.id);
      attempts.push({ model: model.id, ok: true, message: 'Succeeded' });
      return { ok: true, data: parsed, provider: model.provider, model: model.id, attempts };
    } catch (err) {
      attempts.push({ model: model.id, ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return { ok: false, data: null, provider: null, model: null, attempts };
}

/** Snapshot for the AI Resource Manager / Brain page. */
export async function brainStatus() {
  const db = await readDB();
  const models = BRAIN_MODELS.map((m) => {
    const state = {
      enabled: db.settings.brain.modelOrder.includes(m.id) || m.defaultOrder < 50,
      allowed: !(db.settings.strictFreeMode && m.cost === 'paid'),
    };
    return { model: m, ...state };
  });
  return {
    settings: db.settings.brain,
    strictFreeMode: db.settings.strictFreeMode,
    models,
    log: db.brainLog.slice(-40).reverse(),
  };
}

export { brainModel, BRAIN_MODELS };
export type { BrainModel };
export function brainDecisionId() {
  return hashId(`${Date.now()}:${Math.random()}`);
}
