// ─────────────────────────────────────────────────────────────────────────────
// Core domain types for the AI Daily Marketing Autopilot
// ─────────────────────────────────────────────────────────────────────────────

export type ScanMethod = 'api' | 'sitemap' | 'jsonld' | 'listing' | 'html' | 'manual';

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
  name: string;
  url: string;
  description: string | null;
  price: { value: string; currency: string | null } | null;
  category: string | null;
  images: string[];
  highlights: string[];
  availability: string | null;
  brand: string | null;
  scrapedAt: string;
  source: ScanMethod;
  /** Fields that were not available on the website — explicitly marked, never invented */
  missing: string[];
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
  language: 'en' | 'hi' | 'bn' | 'as';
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
}

export interface AutomationSettings {
  websiteScan: boolean;
  productSelection: boolean;
  autoCaption: boolean;
  autoPoster: boolean;
  autoVideoBlueprint: boolean;
  autoContent: boolean;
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

export interface Database {
  website: WebsiteConfig;
  products: Product[];
  promotions: PromotionRecord[];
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
}
