// ─────────────────────────────────────────────────────────────────────────────
// Core domain types for the AI Daily Marketing Autopilot
// ─────────────────────────────────────────────────────────────────────────────

export type ScanMethod = 'api' | 'sitemap' | 'jsonld' | 'listing' | 'html' | 'manual' | 'monitor';

export interface ScanSummary {
  at: string;
  status: 'success' | 'partial' | 'failed';
  productsFound: number;
  newProducts: number;
  updatedProducts: number;
  pagesScanned: number;
  message: string;
  methods: ScanMethod[];
  errors: string[];
}

export interface WebsiteConfig {
  url: string;
  ctaUrl: string;
  name: string;
  autoDetectName: boolean;
  scanFrequency: 'manual' | 'daily' | 'twice-daily' | 'weekly';
  /** Include only these categories (empty = all) */
  categoryFilters: string[];
  selectionPreferences: {
    preferCategories: string[];
    avoidCategories: string[];
    minImages: number;
    preferComplete: boolean;
  };
  /** Max product pages parsed per scan (protects target site) */
  maxPagesPerScan: number;
  lastScan: ScanSummary | null;
  totalProducts: number;
  robotsRespected: boolean;
}

export interface Product {
  id: string;
  /** Original product ID on the Machiavelli store feed (e.g. "001", "PROD-42"). */
  storeId?: string | null;
  /** Canonical product detail page on Machiavelli (e.g. https://machiavelli-in.vercel.app/product/001). */
  productPageUrl?: string | null;
  name: string;
  url: string;
  description: string | null;
  price: { value: string; currency: string | null } | null;
  originalPrice?: string | null;
  category: string | null;
  collection?: string | null;
  images: string[];
  highlights: string[];
  availability: string | null;
  brand: string | null;
  badge?: string | null;
  delivery?: string | null;
  featured?: boolean;
  scrapedAt: string;
  source: ScanMethod;
  /** Fields that were not available on the website — explicitly marked, never invented */
  missing: string[];
  /** Exact star rating synced from the Machiavelli store data source (e.g. "4.8"). */
  rating?: string | null;
  /** Where the rating/price were synced from (store API / Google Sheet). */
  syncedFrom?: string | null;
  /** Listing/update timestamp published by Machiavelli's feed (`updated_at`). */
  listedAt?: string | null;
  /** Exact ISO timestamp when our AI monitor FIRST detected this product live. */
  firstDetectedAt?: string | null;
  /** Task-42: last time this product was SEEN on the live Machiavelli store
   *  feed. Set = the store monitor knows it as a store product; when it stops
   *  appearing in the feed the monitor fires a 'delisted' (ghat gaya) event —
   *  previously delisting only fired for products NOT added by the monitor,
   *  so real store removals were NEVER detected. */
  lastSeenInFeedAt?: string | null;
  /** Task-42: set when the product vanished from the store feed (cleared when
   *  it comes back — that fires a 'relisted' event). */
  delistedAt?: string | null;
}

export type PromotionStatus =
  | 'suggested'
  | 'approved'
  | 'rejected'
  | 'generated'
  | 'downloaded'
  | 'published';

export interface PromotionContentState {
  posterGenerated: boolean;
  posterFiles: string[];
  captionsGenerated: boolean;
  videoScriptGenerated: boolean;
  videoGenerated: boolean;
  videoFile: string | null;
  videoProvider: string | null;
  voiceoverGenerated: boolean;
  voiceoverFile: string | null;
  voiceProvider: string | null;
  finalVideoAssembled: boolean;
  finalVideoFile: string | null;
  downloaded: boolean;
}

export interface PromotionRecord {
  id: string;
  productId: string;
  productName: string;
  productUrl: string;
  selectionDate: string; // YYYY-MM-DD
  promotionDate: string | null;
  reason: string;
  status: PromotionStatus;
  seed: number;
  content: PromotionContentState;
  publishedAt: string | null;
  publishedPlatforms: string[];
  performance: {
    impressions: number | null;
    clicks: number | null;
    visits: number | null;
    notes: string;
  };
}

export type ProviderCategory = 'text' | 'image' | 'video' | 'voice';

export type ProviderStatus = 'ready' | 'needs-key' | 'disabled' | 'error' | 'unknown';

export type ProviderCost = 'free' | 'free-tier' | 'paid';

export interface ProviderInfo {
  id: string;
  name: string;
  category: ProviderCategory;
  website: string;
  docs: string;
  requiresKey: boolean;
  keyEnv: string[];
  /** Honest description of free tier / commercial-use situation */
  accessNotes: string;
  /** Cost classification — STRICT FREE MODE blocks 'paid' entirely */
  cost: ProviderCost;
  /** Does free-tier output carry a watermark? (never bypassed — only reported) */
  watermark: string;
  /** Known resolution/format limitations */
  resolutionLimits: string;
  /** Commercial usage rights as published by the provider */
  commercialUse: string;
  /** Known rate limits / quotas */
  rateLimits: string;
  /** No API available — manual generation + upload path only */
  manualOnly?: boolean;
  /** Task strengths used by the brain to pick models per task kind */
  strengths?: string[];
}

export interface ProviderRuntimeState {
  enabled: boolean;
  order: number;
  status: ProviderStatus;
  lastError: string | null;
  lastChecked: string | null;
  credits: string | null;
  keyConfigured: boolean;
  keyMasked: string | null;
}

export interface VoiceSettings {
  // English + Hindi only (Bengali/Assamese removed on the owner's request).
  language: 'en' | 'hi';
  voiceStyle: 'professional' | 'friendly' | 'energetic' | 'calm' | 'advertising';
  voiceId: string | null;
  provider: string | null;
}

export interface VideoSettings {
  style:
    | 'cinematic'
    | 'minimal'
    | 'lifestyle'
    | 'reel'
    | 'slideshow';
  durationSec: 15 | 20 | 25 | 30;
  subtitles: boolean;
  backgroundMusic: boolean;
  musicFile: string | null;
  /**
   * Scene sources for the local video engine:
   *   'product' → real product images only
   *   'posters' → the designed posters become the video scenes (poster-to-video!)
   *   'mixed'   → both (product photos + poster scenes with baked-in text)
   */
  sourceMode: 'product' | 'posters' | 'mixed';
}

export interface AutomationSettings {
  websiteScan: boolean;
  productSelection: boolean;
  autoCaption: boolean;
  autoPoster: boolean;
  autoVideoBlueprint: boolean;
  autoContent: boolean;
}

export interface BrainSettings {
  /** Priority-ordered model ids for the Chief Marketing Intelligence Agent */
  modelOrder: string[];
  /** Automatically switch to backup brain on failure */
  autoSwitch: boolean;
  /** Max regeneration retries per pipeline step */
  maxRetriesPerStep: number;
  /** Allow the brain to plan tasks with LLM reasoning (falls back to local planner) */
  enabled: boolean;
}

export interface AppSettings {
  noRepeatDays: number;
  automation: AutomationSettings;
  automationSecret: string;
  video: VideoSettings;
  voice: VoiceSettings;
  defaultPosterStyle: string;
  platforms: string[];
  captionTone: string;
  lastAutomationRun: string | null;
  /** STRICT FREE MODE: never call paid APIs — only free/free-tier resources + local engines */
  strictFreeMode: boolean;
  /** 'avoid-watermarked' prefers providers whose free output is watermark-free */
  watermarkPolicy: 'avoid-watermarked' | 'allow-watermarked';
  brain: BrainSettings;
  /** Instagram auto-publish (Meta Graph API). Tokens live in env, never here. */
  instagram?: InstagramSettings;
  /** YouTube auto-publish switch — publishing requires enabled === true (strict owner opt-in). */
  youtube?: { enabled: boolean };
}

// ── Instagram auto-publish (Meta Graph API) ─────────────────────────────────

export interface InstagramSettings {
  /** Master switch for automatic daily publishing. */
  enabled: boolean;
  /** Which placements get the daily video. */
  placements: { reel: boolean; story: boolean; post: boolean };
  /** Optional name for the reel's embedded original audio (e.g. "Skins — KREZUS"). */
  audioName: string;
}

export interface IgPublishRecord {
  date: string;
  account: string;
  placement: 'reel' | 'story' | 'post';
  status: 'ok' | 'processing' | 'error';
  mediaId?: string;
  containerId?: string;
  error?: string;
  at: string;
}

/** An Instagram account connected via the dashboard (token stored encrypted). */
export interface IgStoredAccount {
  id: string;
  name: string;
  host: 'instagram' | 'facebook';
  encToken: string;
  /** Epoch ms when the token dies; null = unknown/never. */
  expiresAt: number | null;
  username?: string;
  accountType?: string;
  status: 'ok' | 'error';
  error?: string;
  at: string;
}

/** A YouTube channel connected via the dashboard (refresh token encrypted). */
export interface YtStoredAccount {
  id: string;
  /** Channel title (human name). */
  name: string;
  channelId: string;
  encRefreshToken: string;
  subscriberCount?: string;
  at: string;
}

export interface YtPublishRecord {
  date: string;
  channel: string;
  status: 'ok' | 'error' | 'withdrawn';
  videoId?: string;
  error?: string;
  at: string;
}

// ── AI Brain / Agents ────────────────────────────────────────────────────────

export type AgentId =
  | 'cmia'
  | 'research-analyst'
  | 'creative-director'
  | 'copywriter'
  | 'image-designer'
  | 'video-director'
  | 'video-producer'
  | 'voice-artist'
  | 'quality-controller';

export interface BrainDecision {
  id: string;
  ts: string;
  agent: AgentId;
  agentName: string;
  task: string;
  decision: string;
  provider: string | null;
  model: string | null;
  source: 'brain' | 'local' | 'engine';
  ok: boolean;
  detail: string;
  promotionId: string | null;
}

export interface CreativeBrief {
  id: string;
  promotionId: string;
  productId: string;
  concept: string;
  angle: string;
  audience: string;
  hook: string;
  tone: string;
  headline: string;
  poster: {
    styleId: string;
    layoutNotes: string;
    typography: string;
    composition: string;
    highlights: string[];
  };
  video: {
    opening: string;
    pacing: string;
    ctaPlacement: string;
    style: VideoSettings['style'];
    sceneNotes: string[];
  };
  caption: {
    curiositySlant: string;
    productSlant: string;
    lifestyleSlant: string;
  };
  hashtags: string[];
  whyThisConcept: string;
  alternativeConcepts: string[];
  source: 'brain' | 'local';
  createdAt: string;
}

export interface QcIssue {
  severity: 'error' | 'warning';
  area: 'captions' | 'posters' | 'video' | 'voiceover' | 'links' | 'data' | 'watermark';
  message: string;
  /** Which agent should regenerate to fix this */
  regenAgent: AgentId | null;
}

export interface QcReport {
  id: string;
  promotionId: string;
  ts: string;
  passed: boolean;
  issues: QcIssue[];
  checksRun: string[];
  reviewedBy: 'quality-controller (local rules)' | 'quality-controller (brain+rules)';
}

export interface MarketingMemory {
  conceptsUsed: { concept: string; category: string | null; productId: string; date: string }[];
  hooksUsed: { hook: string; productId: string; date: string }[];
  stylesUsed: { posterStyle: string; videoStyle: string; concept: string; productId: string; date: string }[];
  providersUsed: { provider: string; category: string; date: string; ok: boolean }[];
  learnings: { at: string; kind: string; summary: string }[];
}

export interface ProviderUsage {
  daily: Record<string, number>; // YYYY-MM-DD -> count
  monthly: Record<string, number>; // YYYY-MM -> count
}

export interface ChecklistState {
  promotionId: string | null;
  date: string;
  items: Record<string, boolean>; // key -> done
}

export interface TrackingEvent {
  id: string;
  ts: string;
  code: string;
  target: string;
  referer: string | null;
  ua: string | null;
  platform: string | null;
}

export interface ShortLink {
  code: string;
  target: string;
  platform: string;
  campaignId: string | null;
  createdAt: string;
  label: string;
}

export interface Campaign {
  id: string;
  promotionId: string | null;
  name: string;
  productId: string | null;
  productName: string;
  platform: string;
  utm: { source: string; medium: string; campaign: string; content: string; term: string };
  url: string;
  shortCode: string | null;
  createdAt: string;
  metrics: {
    impressions: number | null;
    clicks: number | null;
    visits: number | null;
    notes: string;
    updatedAt: string | null;
  };
}

export interface AnalyticsConfig {
  ga4PropertyId: string;
  gscSiteUrl: string;
}

export interface LogEntry {
  ts: string;
  level: 'info' | 'warn' | 'error' | 'success';
  scope: string;
  message: string;
}

export interface CaptionVariant {
  style: 'curiosity' | 'product' | 'lifestyle';
  caption: string;
  hashtags: string[];
  cta: string;
}

export interface PlatformCaption {
  platform: string;
  text: string;
  hashtags: string[];
  charCount: number;
}

export interface VideoScene {
  id: number;
  durationSec: number;
  visualDescription: string;
  cameraAngle: string;
  cameraMovement: string;
  lighting: string;
  background: string;
  imagePrompt: string;
  videoPrompt: string;
  textOverlay: string;
  transition: string;
  /** Pack videos: which product this shot belongs to (drives image overrides). */
  productId?: string;
  /** Task-33 five-section clip architecture: 0=intro(A) 1..3=product(B..D) 4=outro(E). */
  section?: number;
  /** Canvas-rendered title/outro card instead of a product photo. */
  titleCard?: boolean;
  /** Price chip text for the overlay (verbatim, only when listed). */
  priceText?: string;
  /** A short verbatim highlight line for the overlay. */
  highlightText?: string;
}

export interface VideoBlueprint {
  id: string;
  productId: string;
  style: VideoSettings['style'];
  totalDurationSec: number;
  aspect: '9:16';
  resolution: '1080x1920';
  voiceoverScript: string;
  scenes: VideoScene[];
  createdAt: string;
}

/** One product entry inside the daily auto-pack. */
export interface PackItem {
  productId: string;
  productName: string;
  productUrl: string;
  posterRelPath: string | null;
  captionVariants: CaptionVariant[];
}

/**
 * The fully-automatic daily content pack: AI picks 5 products, renders 5
 * posters + captions, and assembles ONE combined vertical video — ready to
 * download before 7 AM, zero manual steps.
 */
export interface DailyPack {
  date: string; // YYYY-MM-DD
  status: 'generating' | 'ready' | 'failed';
  productIds: string[];
  items: PackItem[];
  videoRelPath: string | null;
  /** Audio-content signature — a pack whose video predates an audio policy change (e.g. "no music") is stale and rebuilds automatically. */
  audioSig?: string;
  /** Task-41k: signature of the voiceover file itself — set the moment the
   *  voiceover is (re)generated so later resume passes do NOT re-synthesize
   *  it (each re-synth ate 60-90s of the 300s budget and starved assembly). */
  voiceAudioSig?: string;
  /** Video-only sync policy: changing it re-edits pictures without re-synthesizing an approved voice. */
  videoSyncSig?: string;
  /** Spoken handoff markers are valid only for this precise voice file and product selection. */
  sectionAlignment?: { voiceRelPath: string; productIds: string[]; durationSec: number; boundaries: number[]; method: 'gemini-audio' | 'local-acoustic' | 'script-estimate' | 'owner-manual' };
  /** Do not burn quota retrying a known failing alignment model on every cron tick. */
  sectionAlignmentFailure?: { voiceRelPath: string; syncSig: string; message: string };
  /** Cache key for an edit plan, so a plan mentioning yesterday's products is never reused. */
  editPlanSignature?: string;
  /** Task-41l: when today's selection was last re-picked (ISO time) — the
   *  fresh-product promptness rule may unlock the lock AT MOST ONCE per day;
   *  more than one re-pick and two product sets keep flip-flopping (each
   *  flip rewrites the script -> new scene keys -> full re-render -> the
   *  300s lambda dies at scene 8/10, forever). */
  rePickedAt?: string;
  /** Task-28: how the voiceover was shaped to the script (line-by-line pacing). */
  voiceShape?: string;
  /** Task-36: WHICH engine actually spoke (elevenlabs / gemini-tts / speechify / local-core …). */
  voiceEngine?: string;
  /** Task-36: why the higher-priority engines failed (diagnostic — surfaced in /api/pack). */
  voiceCauses?: string[];
  /** Task-30: real voice length (video follows it — complete voice rule). */
  voiceDurSec?: number;
  /** Task-30: the shaped per-line voice grid (all AI artifacts in Supabase). */
  scriptTimeline?: { start: number; end: number }[];
  /** Task-28: measured audio levels of the FINAL video ("video me awaz"). */
  mixCheck?: { meanDb: string; maxDb: string; ok: boolean };
  voiceoverRelPath: string | null;
  pdfRelPath: string | null;
  videoDurationSec: number | null;
  createdAt: string;
  readyAt: string | null;
  errors: string[];
  /** Human-readable current step, e.g. "Poster 3/5…" (for the UI). */
  progress?: string | null;
  /** Liveness marker — a 'generating' pack with an old heartbeat is dead. */
  heartbeatAt?: string | null;
  /** Hook Script Writer AI output — the full retention voiceover script. */
  hookScript?: {
    full: string;
    segments: { t: string; line: string; beat: string; direction: string }[];
    donts: string[];
    language: 'en' | 'hi';
    source: 'ai' | 'template';
    aiNote?: string;
  } | null;
  /** Task-42: per-video social captions + #hashtags — one set for Facebook,
   *  one set for Instagram ("haar baar video ke hisab se Acha captions,
   *  #Hastag lekh dega ek Facebook ke liye dusra Instagram ke liye"). Saved
   *  inside the pack record → persisted to Supabase automatically. */
  socialCaptions?: SocialCaptions | null;
  /** Edit Director AI output — per-scene edit plan the video engine executes. */
  editPlan?: {
    scenes: {
      id: number;
      transition: string;
      motion: string;
      textAnim: string;
      sfx: { t: number; type: string }[];
      voiceRate: number;
      note: string;
    }[];
    sfx: { t: number; type: string }[];
    soundDesign: { music: string; sfxLevel: string; ambience: string };
    donts: string[];
    source: 'ai' | 'template';
    aiNote?: string;
  } | null;
}

/** Task-42 — the daily video's ready-to-post captions: separate, optimized
 *  copy for Facebook and Instagram (AI-written from the real video content,
 *  deterministic template fallback — never blocks, never invents facts). */
export interface SocialCaptions {
  facebook: { caption: string; hashtags: string[] };
  instagram: { caption: string; hashtags: string[] };
  source: string; // 'ai:gemini' | 'ai:groq' | 'ai:cerebras' | 'template'
  generatedAt: string;
}

/** A change the agentic Machiavelli monitor detected on the store feed. */
export interface StoreEvent {
  at: string;
  type: 'added' | 'updated' | 'delisted' | 'relisted';
  productId: string;
  storeId?: string | null;
  productName: string;
  detail: string;
  /** When Machiavelli itself reported this product listed/updated (`updated_at`). */
  listedAt?: string | null;
  /** True when the event was triggered by a webhook push vs polling. */
  via?: 'poll' | 'webhook' | 'cron';
}

export interface MonitorState {
  lastRunAt: string | null;
  lastStatus: 'ok' | 'fallback' | 'unreachable' | 'never';
  /** Live source reported by Machiavelli's /api/products endpoint. */
  feedSource?: 'google-sheets' | 'fallback-cache' | 'custom-url' | 'unknown' | null;
  /** Timestamp Machiavelli's feed reported in `lastUpdated`. */
  feedLastUpdated?: string | null;
  /** Store feed endpoint currently linked. */
  apiUrl?: string | null;
  storeOrigin?: string | null;
  feedCount: number;
  totalInactive?: number;
  trackedCount: number;
  added: number;
  updated: number;
  /** Task-42: products that vanished from the store feed in the last pass. */
  delisted?: number;
  /** Last time an instant webhook ping arrived from Machiavelli / Sheets. */
  lastWebhookAt?: string | null;
  /** Diagnostic message when feed is in fallback or unreachable mode. */
  lastError?: string | null;
}

/** One dashboard visit (anonymised visitor id = first-party cookie uuid). */
export interface VisitEvent {
  at: string;
  vid: string; // short anonymised id
  path: string;
}

/** Unique-visitor stats — repeats by the same visitor NEVER inflate `unique`. */
export interface VisitorStats {
  visitorIds: string[]; // every distinct visitor, all time
  totalVisits: number; // repeat visits counted here only
  events: VisitEvent[]; // recent activity ("kab aaye") — pruned
  updatedAt: string | null;
}

export interface Database {
  website: WebsiteConfig;
  products: Product[];
  promotions: PromotionRecord[];
  packs: DailyPack[]; // newest first — one auto-generated pack per day
  /** Task-31: APPEND-ONLY list of every product whose video was ever made
   *  (packs[].items gets overwritten on re-picks — this list never forgets,
   *  so "jo bana tha wo kabhi nahi aayega" is guaranteed). */
  servedProductIds?: string[];
  providers: Record<string, ProviderRuntimeState>;
  settings: AppSettings;
  checklist: ChecklistState;
  analytics: AnalyticsConfig;
  campaigns: Campaign[];
  shortLinks: ShortLink[];
  events: TrackingEvent[];
  logs: LogEntry[];
  secrets: Record<string, string>;
  captions: Record<string, CaptionVariant[]>; // promotionId -> variants
  blueprints: Record<string, VideoBlueprint>; // promotionId -> blueprint
  briefs: Record<string, CreativeBrief>; // promotionId -> creative brief
  qcReports: Record<string, QcReport>; // promotionId -> latest QC report
  brainLog: BrainDecision[];
  memory: MarketingMemory;
  usage: Record<string, ProviderUsage>; // providerId -> usage counters
  /** Task-44: free-tier VOICE SLOT ROTATION usage meter — slotId -> 'YYYY-MM'
   *  -> chars synthesized this month. A slot retires at ~90% of its free
   *  quota and the NEXT Hindi/Hinglish-female slot takes over (owner:
   *  "Khatam hone se pehle hi hum dusre me shift karenge"). */
  voiceSlots?: { usage: Record<string, Record<string, number>> };
  /** Agentic Machiavelli store monitor — recent change events (newest first). */
  storeEvents?: StoreEvent[];
  monitor?: MonitorState;
  /** Unique visitor tracking (dashboard). */
  visitors?: VisitorStats;
  /** Instagram auto-publish log (newest first). */
  instagramLog?: IgPublishRecord[];
  /** Encrypted Meta app credentials (dashboard-pasted; never plaintext). */
  publisherAuth?: { encAppId: string; encAppSecret: string; at: string };
  /** Instagram accounts connected through the dashboard (tokens encrypted). */
  instagramAccounts?: IgStoredAccount[];
  /** Encrypted Google OAuth client credentials + pending OAuth state. */
  youtubeAuth?: { encClientId: string; encClientSecret: string; pendingState?: string; pendingStateAt?: string; at: string };
  /** YouTube channels connected through the dashboard (refresh tokens encrypted). */
  youtubeAccounts?: YtStoredAccount[];
  /** YouTube auto-publish log (newest first). */
  youtubeLog?: YtPublishRecord[];
}
