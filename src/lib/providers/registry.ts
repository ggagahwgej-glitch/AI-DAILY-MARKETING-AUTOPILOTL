import type { ProviderInfo } from '../types';

// ─────────────────────────────────────────────────────────────────────────────
// Static provider registry. Honest access notes — we do NOT assume free API
// access; each entry documents what is required to actually use it.
// ─────────────────────────────────────────────────────────────────────────────

export const PROVIDERS: ProviderInfo[] = [
  // ── Text (captions, headlines, selection commentary) ───────────────────────
  {
    id: 'gemini-text',
    name: 'Google Gemini',
    category: 'text',
    website: 'https://aistudio.google.com/',
    docs: 'https://ai.google.dev/gemini-api/docs',
    requiresKey: true,
    keyEnv: ['GEMINI_API_KEY'],
    accessNotes: 'Free tier available with a Google AI Studio API key (rate-limited). Commercial use allowed per Google terms.',
  },
  {
    id: 'openai-text',
    name: 'OpenAI-compatible API',
    category: 'text',
    website: 'https://platform.openai.com/',
    docs: 'https://platform.openai.com/docs/api-reference/chat',
    requiresKey: true,
    keyEnv: ['OPENAI_API_KEY'],
    accessNotes: 'Paid API (usage-based). Works with any OpenAI-compatible endpoint via OPENAI_BASE_URL.',
  },
  {
    id: 'template-composer',
    name: 'Local Template Composer',
    category: 'text',
    website: '',
    docs: '',
    requiresKey: false,
    keyEnv: [],
    accessNotes: 'Built-in deterministic composer. Needs no key or network. Uses only verified product data — never invents claims. Always available as the final fallback.',
  },

  // ── Image ──────────────────────────────────────────────────────────────────
  {
    id: 'google-imagen',
    name: 'Google Imagen (Gemini API)',
    category: 'image',
    website: 'https://aistudio.google.com/',
    docs: 'https://ai.google.dev/gemini-api/docs/imagen',
    requiresKey: true,
    keyEnv: ['GOOGLE_IMAGEN_API_KEY', 'GEMINI_API_KEY'],
    accessNotes: 'Image generation via Gemini API key. Usage limits apply; commercial use per Google terms.',
  },
  {
    id: 'ideogram',
    name: 'Ideogram',
    category: 'image',
    website: 'https://ideogram.ai/',
    docs: 'https://developer.ideogram.ai/',
    requiresKey: true,
    keyEnv: ['IDEOGRAM_API_KEY'],
    accessNotes: 'Official API with free trial credits for new accounts; paid plans afterwards. Strong at typography in images.',
  },
  {
    id: 'adobe-firefly',
    name: 'Adobe Firefly Services',
    category: 'image',
    website: 'https://firefly.adobe.com/',
    docs: 'https://developer.adobe.com/firefly-services/docs/firefly/',
    requiresKey: true,
    keyEnv: ['FIREFLY_CLIENT_ID', 'FIREFLY_CLIENT_SECRET'],
    accessNotes: 'Enterprise/developer API (OAuth). Requires an Adobe developer account; free trial credits available. Designed for commercial-safe generation.',
  },
  {
    id: 'manual-poster',
    name: 'Built-in Poster Renderer (manual fallback)',
    category: 'image',
    website: '',
    docs: '',
    requiresKey: false,
    keyEnv: [],
    accessNotes: 'Local design engine that composes posters from the REAL product image + extracted data. Always available, offline, and free. Use this when generative APIs are unavailable.',
  },

  // ── Video ──────────────────────────────────────────────────────────────────
  {
    id: 'google-veo',
    name: 'Google Veo (Flow / Gemini API)',
    category: 'video',
    website: 'https://deepmind.google/models/veo/',
    docs: 'https://ai.google.dev/gemini-api/docs/video',
    requiresKey: true,
    keyEnv: ['GOOGLE_VEO_API_KEY', 'GEMINI_API_KEY'],
    accessNotes: 'Veo video generation via Gemini API where available (region/model dependent). Paid/limited free tier; verify current availability for your account.',
  },
  {
    id: 'pixverse',
    name: 'PixVerse',
    category: 'video',
    website: 'https://pixverse.ai/',
    docs: 'https://docs.pixverse.ai/',
    requiresKey: true,
    keyEnv: ['PIXVERSE_API_KEY'],
    accessNotes: 'Official API; free credits on signup with paid top-ups. Good social-style video output.',
  },
  {
    id: 'kling',
    name: 'Kling AI',
    category: 'video',
    website: 'https://klingai.com/',
    docs: 'https://docs.qingque.cn/d/home/eZQBMnSM4PCx5SDk1GmYQICGt',
    requiresKey: true,
    keyEnv: ['KLING_ACCESS_KEY', 'KLING_SECRET_KEY'],
    accessNotes: 'Official API with JWT signing (access key + secret). Credits-based pricing; free trial credits for new accounts.',
  },
  {
    id: 'vidu',
    name: 'Vidu',
    category: 'video',
    website: 'https://www.vidu.com/',
    docs: 'https://docs.vidu.com/',
    requiresKey: true,
    keyEnv: ['VIDU_API_KEY'],
    accessNotes: 'Official API. Credits-based; free trial credits for new accounts.',
  },
  {
    id: 'slideshow-fallback',
    name: 'FFmpeg Animated Slideshow (manual fallback)',
    category: 'video',
    website: '',
    docs: '',
    requiresKey: false,
    keyEnv: [],
    accessNotes: 'Local FFmpeg engine: Ken Burns motion over REAL product images, text overlays, transitions, CTA end card. Always available, offline, and free.',
  },

  // ── Voice ──────────────────────────────────────────────────────────────────
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    category: 'voice',
    website: 'https://elevenlabs.io/',
    docs: 'https://elevenlabs.io/docs/api-reference/text-to-speech/convert',
    requiresKey: true,
    keyEnv: ['ELEVENLABS_API_KEY'],
    accessNotes: 'Free tier (limited characters/month) with paid plans. High-quality multilingual voices including Hindi; Bengali/Assamese support varies by model.',
  },
  {
    id: 'ttsmaker',
    name: 'TTSMaker',
    category: 'voice',
    website: 'https://ttsmaker.com/',
    docs: 'https://ttsmaker.com/docs-api',
    requiresKey: true,
    keyEnv: ['TTSMAKER_API_KEY'],
    accessNotes: 'Free API quota with a free token (register on their site). Permitted for commercial use per their FAQ, with rate limits.',
  },
  {
    id: 'azure-speech',
    name: 'Microsoft Azure Speech',
    category: 'voice',
    website: 'https://azure.microsoft.com/products/ai-services/ai-speech',
    docs: 'https://learn.microsoft.com/azure/ai-services/speech-service/rest-text-to-speech',
    requiresKey: true,
    keyEnv: ['AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION'],
    accessNotes: 'Free tier (limited chars/month) then paid. Broad Indian-language coverage (Hindi, Bengali, Assamese voices available).',
  },
  {
    id: 'manual-voice',
    name: 'Script + Manual Voiceover (fallback)',
    category: 'voice',
    website: '',
    docs: '',
    requiresKey: false,
    keyEnv: [],
    accessNotes: 'Download the ready-to-record voiceover script, record it yourself (or use browser speech preview), then upload the audio. Always available.',
  },
];

export function providerInfo(id: string): ProviderInfo | undefined {
  return PROVIDERS.find((p) => p.id === id);
}
