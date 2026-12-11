// ─────────────────────────────────────────────────────────────────────────────
// Configurable model registry for the Chief Marketing Intelligence Agent.
// Primary brain: Gemini. Backup brains: Groq, Cerebras, OpenRouter, HF.
// Never assume unlimited free access — every entry documents its real limits.
// ─────────────────────────────────────────────────────────────────────────────

export type BrainProvider = 'gemini' | 'groq' | 'cerebras' | 'openrouter' | 'huggingface' | 'github-models' | 'mistral' | 'sambanova' | 'pollinations' | 'openai';

export interface BrainModel {
  id: string;
  provider: BrainProvider;
  label: string;
  /** Model string sent to the provider API */
  apiModel: string;
  keyEnv: string[];
  cost: 'free' | 'free-tier' | 'paid';
  strengths: ('reasoning' | 'creative' | 'json' | 'fast' | 'multilingual')[];
  freeNotes: string;
  defaultOrder: number;
}

export const BRAIN_MODELS: BrainModel[] = [
  {
    id: 'gemini-2.0-flash',
    provider: 'gemini',
    label: 'Gemini 2.0 Flash (primary brain)',
    apiModel: 'gemini-2.0-flash',
    keyEnv: ['GEMINI_API_KEY'],
    cost: 'free-tier',
    strengths: ['reasoning', 'creative', 'json', 'multilingual', 'fast'],
    freeNotes: 'Free tier via Google AI Studio key (rate-limited). Strong multilingual + JSON reliability.',
    defaultOrder: 0,
  },
  {
    id: 'gemini-2.5-flash',
    provider: 'gemini',
    label: 'Gemini 2.5 Flash',
    apiModel: 'gemini-2.5-flash',
    keyEnv: ['GEMINI_API_KEY'],
    cost: 'free-tier',
    strengths: ['reasoning', 'creative', 'json', 'multilingual'],
    freeNotes: 'Free tier via Google AI Studio key (rate-limited).',
    defaultOrder: 1,
  },
  {
    id: 'groq-llama-3.3-70b',
    provider: 'groq',
    label: 'Groq · Llama 3.3 70B (backup brain)',
    apiModel: 'llama-3.3-70b-versatile',
    keyEnv: ['GROQ_API_KEY'],
    cost: 'free-tier',
    strengths: ['reasoning', 'json', 'fast'],
    freeNotes: 'Genuinely free developer tier — very fast inference, per-minute/per-day token budgets.',
    defaultOrder: 2,
  },
  {
    id: 'groq-llama-8b-fast',
    provider: 'groq',
    label: 'Groq · Llama 3.1 8B Instant (fast tasks)',
    apiModel: 'llama-3.1-8b-instant',
    keyEnv: ['GROQ_API_KEY'],
    cost: 'free-tier',
    strengths: ['fast', 'json'],
    freeNotes: 'Free tier — best for short copy and quick structured tasks.',
    defaultOrder: 3,
  },
  {
    id: 'cerebras-llama-3.3-70b',
    provider: 'cerebras',
    label: 'Cerebras · Llama 3.3 70B (backup brain)',
    apiModel: 'llama-3.3-70b',
    keyEnv: ['CEREBRAS_API_KEY'],
    cost: 'free-tier',
    strengths: ['reasoning', 'fast', 'json'],
    freeNotes: 'Free tier on open models with wafer-fast inference — rate-limited.',
    defaultOrder: 4,
  },
  {
    id: 'openrouter-llama-free',
    provider: 'openrouter',
    label: 'OpenRouter · Llama 3.3 70B :free',
    apiModel: 'meta-llama/llama-3.3-70b-instruct:free',
    keyEnv: ['OPENROUTER_API_KEY'],
    cost: 'free-tier',
    strengths: ['creative', 'reasoning', 'json'],
    freeNotes: 'Free ":free" model variant — ~20 req/min typical. STRICT FREE MODE never selects paid OpenRouter models.',
    defaultOrder: 5,
  },
  {
    id: 'hf-llama-free',
    provider: 'huggingface',
    label: 'Hugging Face · Llama 3.3 70B Instruct',
    apiModel: 'meta-llama/Llama-3.3-70B-Instruct',
    keyEnv: ['HF_API_KEY'],
    cost: 'free-tier',
    strengths: ['creative', 'reasoning'],
    freeNotes: 'Free Inference Providers quota (rate-limited, may queue under load).',
    defaultOrder: 6,
  },
  {
    id: 'github-models-llama',
    provider: 'github-models',
    label: 'GitHub Models · Llama 3.3 70B (free)',
    apiModel: 'Llama-3.3-70B-Instruct',
    keyEnv: ['GITHUB_TOKEN', 'GITHUB_MODELS_TOKEN'],
    cost: 'free-tier',
    strengths: ['reasoning', 'creative', 'json'],
    freeNotes: 'Free rate-limited model access with a free GitHub personal access token — no payment needed.',
    defaultOrder: 7,
  },
  {
    id: 'mistral-small',
    provider: 'mistral',
    label: 'Mistral · Small (free tier)',
    apiModel: 'mistral-small-latest',
    keyEnv: ['MISTRAL_API_KEY'],
    cost: 'free-tier',
    strengths: ['reasoning', 'fast', 'json', 'multilingual'],
    freeNotes: 'La Plateforme free tier (rate-limited) — no payment needed to start.',
    defaultOrder: 8,
  },
  {
    id: 'sambanova-llama',
    provider: 'sambanova',
    label: 'SambaNova · Llama 3.3 70B (free tier)',
    apiModel: 'Meta-Llama-3.3-70B-Instruct',
    keyEnv: ['SAMBANOVA_API_KEY'],
    cost: 'free-tier',
    strengths: ['reasoning', 'fast', 'json'],
    freeNotes: 'Free cloud tier with very fast inference — rate-limited.',
    defaultOrder: 9,
  },
  {
    id: 'pollinations-openai',
    provider: 'pollinations',
    label: 'Pollinations (free, no key)',
    apiModel: 'openai',
    keyEnv: [],
    cost: 'free',
    strengths: ['creative', 'fast'],
    freeNotes: 'Free OpenAI-compatible text API — NO key needed. Public fair-use rate limits.',
    defaultOrder: 10,
  },
  {
    id: 'openai-gpt-4o-mini',
    provider: 'openai',
    label: 'OpenAI · GPT-4o mini (paid — blocked in Strict Free Mode)',
    apiModel: 'gpt-4o-mini',
    keyEnv: ['OPENAI_API_KEY'],
    cost: 'paid',
    strengths: ['reasoning', 'creative', 'json'],
    freeNotes: 'Usage-based pricing. Only used when Strict Free Mode is OFF and a key is configured.',
    defaultOrder: 7,
  },
];

export function brainModel(id: string): BrainModel | undefined {
  return BRAIN_MODELS.find((m) => m.id === id);
}
