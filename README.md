# AI Daily Marketing Autopilot

For moving to another Arena/Supabase/Vercel account, read [PORTABILITY.md](PORTABILITY.md) before exporting data. Never commit raw Supabase Storage objects, `data/db.json`, API keys or private customer information to GitHub.

An AI-powered **daily marketing automation platform** for product listing websites.

> This is **not** a marketplace, dropshipping tool, or affiliate engine.
> You list products on **your website**. This system markets them — one product,
> one campaign, every day — and brings buyers back to your site.

---

## What it does

1. **Connects to your website** (any URL — nothing is hardcoded).
2. **Scans the products already listed on it** (official API → sitemap.xml →
   Schema.org → listing pages → HTML, always respecting robots.txt).
3. **Selects one product per day** with a transparent scoring model and a
   persistent **30-day no-repeat memory** (configurable).
4. **Thinks before it creates** — the CMIA central brain (with specialised
   agents A–H) evaluates multiple marketing concepts, picks one, and directs
   every asset from a single coherent creative brief. Multi-provider AI
   (Gemini/Groq/Cerebras/OpenRouter/HF + image/video/voice providers) with
   automatic backup switching, strict free mode, watermark intelligence and a
   permanent local FFmpeg/Canvas fallback — one complete package per day
   without paid credits.
5. **Generates marketing creatives** — posters, captions, video blueprints,
   voiceovers and a final vertical video — using the **real product image and
   real product data only**. Nothing is ever invented: missing fields are marked
   *unavailable*, never faked.
6. **Prepares publishing** — platform-optimized captions, tracked UTM/short
   links, a daily checklist and one-click asset bundles. Publishing is always
   manual and explicit.

**Primary objective: website traffic and buyer engagement.**

## Tech stack

- **Next.js 15** (App Router) + **React 19** + **TypeScript** + **Tailwind CSS**
- **@napi-rs/canvas** — poster rendering engine (6 design styles × 4 formats)
- **FFmpeg** — video assembly (Ken Burns motion, overlays, subtitles, audio mix,
  CTA end card; `bin/ffmpeg` locally, `FFMPEG_PATH`, `ffmpeg-static`, or PATH)
- **File-backed JSON store** (`data/db.json`) behind a small adapter — swap in
  Supabase/Postgres later without touching route handlers or domain logic
- Owner-only `/connections` saves runtime values in the private server-side secret registry (`data/secrets.json`). The first save uses the same Supabase project as the existing shared registry and issues an HttpOnly owner session; secret values are never returned to the browser. Environment variables remain optional fallbacks. See [PORTABILITY.md](PORTABILITY.md).

## Quick start

```bash
npm install
npm run dev        # http://localhost:3000
# production
npm run build && npm run start
```

1. Open **Website Connection** → enter your website URL + CTA URL.
2. **Product Scanner** → *Scan website now*.
3. **Daily Product** → review the AI pick → *Approve*.
4. **Creative Studio / Video Studio / Voice Studio** → generate & download.
5. **Publishing Checklist** → copy captions, download the ZIP, publish manually,
   *Mark as published*.

For website-based credentials, open **`/connections`**. The first save must use
the same Supabase project as the app's existing shared secret registry; that
registry needs its bootstrap URL and service-role/secret key to be reachable.
Individual Supabase, YouTube, Machiavelli-in and provider values can then be
pasted and changed in the website without adding new Vercel variables. If the
registry is unavailable, saves fail closed rather than becoming instance-local.

### Testing without a public site

A demo product website lives in `demo-site/` (test fixture with Schema.org
markup, sitemap and robots.txt):

```bash
cd demo-site && python3 -m http.server 8090
# then connect http://localhost:8090 in Website Connection
```

## Pages

| Page | Purpose |
|---|---|
| Dashboard | Daily content control center: today's product, pipeline status, actions, checklist |
| Website Connection | Website URL, CTA URL, name (auto-detected), scan settings |
| Product Scanner | Scan status, catalogue grid, search, manual add-by-URL |
| Daily Product | Selection + "why chosen", approve/reject/regenerate, manual override, no-repeat memory |
| Creative Studio | Posters (preview/regenerate/download/6 styles/4 formats) + 3 caption variations + platform adaptations |
| Video Studio | Scene-by-scene blueprint (10 fields/scene), provider-chain generation, FFmpeg assembly, MP4 export |
| Voice Studio | Script editing, languages (EN/HI/BN/AS), voice styles, TTS providers, browser preview, manual upload |
| AI Brain & Agents | CMIA control center: brain settings, model registry, agent team, autonomous workflow runner, AI Resource Manager, decision log, marketing memory |
| AI Providers | Provider cards, masked API keys, fallback ordering, honest access notes, manual fallbacks, watermark & commercial-use info |
| Publishing Checklist | Daily checklist, asset downloads, ZIP bundle, tracked links, mark-as-published |
| Analytics | UTM builder, short-link click tracking, manual metrics, GA4/GSC config, AI insights |
| Settings | Automation toggles, no-repeat window, generation defaults, cron endpoint |
| Connections | Owner-only Supabase, YouTube/Google, Machiavelli-in and provider runtime values; bulk `KEY=value` paste and private-bucket ensure |

## Multi-provider AI architecture

Every asset type runs through a **priority-ordered fallback chain** ending in an
always-available local/manual engine. Providers without keys are skipped with an
explicit status — the app **never fakes successful generation**. Every provider
carries honest metadata: cost class (free / free-tier / paid), watermark policy,
resolution limits, commercial-use terms and rate limits.

| Chain | Providers |
|---|---|
| Text / brain | Gemini (primary) → Groq → Cerebras → OpenRouter → Hugging Face → OpenAI-compatible → **Local Template Composer (offline)** |
| Image | Google Imagen → Ideogram → Adobe Firefly → Bing Image Creator (manual) → **Built-in Poster Renderer (offline)** |
| Video | Google Veo → PixVerse → Kling → Vidu → Runway (manual) → **FFmpeg Slideshow (offline)** |
| Voice | ElevenLabs → TTSMaker → Azure Speech → Piper/open-source TTS (manual) → **Script + manual recording upload** |

Configure keys in **Connections** or **AI Providers** (stored server-side only,
shown masked), or in `.env.local` as a fallback (see `.env.example`). If a service has no accessible API, the UI
offers a button to open its official website and upload the generated result.

## AI Brain & Agents (CMIA)

The **Chief Marketing Intelligence Agent** is a task-orchestration system with
persistent memory and decision-making — not a chatbot. It plans the daily
campaign, assigns work to specialised agents, chooses the AI model per task,
reviews outputs, requests regeneration when quality checks fail, and switches
providers on failure. Every decision is recorded in a persistent decision log.

**Agents (structured inputs/outputs under one shared task context):**

| Agent | Responsibility |
|---|---|
| A · Product Research Analyst | Website-catalogue analysis (data completeness, visuals, category mix, marketing potential) → daily product pick with 30-day no-repeat memory |
| B · Creative Director | Develops competing concepts (e.g. everyday style / minimalist / gift / lifestyle / personal expression), selects ONE, writes the creative brief — poster look, video message, hook, CTA placement |
| C · Copywriter | Hooks, captions, headlines, hashtags, highlights, video script — all aligned with the brief, never inventing product facts |
| D · Image Designer | Posters from the product's ORIGINAL images using the brief's layout/typography direction |
| E · Video Director | Scene-by-scene direction: camera, lighting, transitions, visual prompts, text overlays |
| F · Video Production | Production-tool selection (generative API or local FFmpeg engine) + assembly |
| G · Voice Artist | Natural voiceovers (EN/HI/BN/AS) via the provider chain + honest manual fallback |
| H · Quality Controller | Accuracy, quality, readability, product consistency, watermark status, correct website links — requests regeneration when output is wrong |

**Creative decision-making:** all assets in one campaign follow ONE coherent
concept chosen from evaluated alternatives (the brief records what was
considered and why). Recently used concepts are avoided per category.

**Self-improving memory:** promoted products, concepts, hooks, poster/video
styles and real campaign results are persisted. Learnings (preferred categories,
styles, hooks) are computed from **recorded clicks/visits only** — performance
data is never invented.

**Configurable model registry:** the brain's model chain (Gemini primary;
Groq / Cerebras / OpenRouter / Hugging Face backups) is user-configurable with
documented real free-tier limits — unlimited free access is never assumed.

**STRICT FREE MODE (on by default):** when enabled, paid APIs are blocked at
the chain level — only free/free-tier resources and local engines are used.
Paid providers can be disabled completely; free-resource usage is shown on the
AI Resource Manager dashboard. The app never falsely advertises unlimited free
usage.

**Watermark intelligence:** each provider records whether free output carries a
watermark, its resolution limits and commercial-use terms. Watermark status is
shown before download. Watermarks are **never removed or bypassed**.

**Autonomous daily workflow** (`POST /api/agents/run`, or the button on the
AI Brain & Agents page):

```
Product Research → Selection → Creative Concept → Copy → Poster Design
→ Video Direction → Production-Tool Selection → Voiceover → Assembly
→ Quality Checks (with regeneration requests) → Package for Approval
```

The brain **never publishes** — the complete package always waits for explicit
user approval.

## Automation

Toggle individual steps in **Settings**. The daily workflow:

```
Website Scan → Product Selection → User Approval → Content Generation
→ Creative Review → Download & Publish → Performance Tracking
```

Cron-compatible endpoint (e.g. Vercel Cron, cron-job.org):

```
GET /api/automation?secret=<AUTOMATION_SECRET>
```

**Auto-publishing is permanently disabled by design.** Content can be generated
automatically; publishing always requires explicit human confirmation.

## Traffic intelligence

- Campaign links are UTM-tagged and wrapped in short links (`/r/<code>`) that
  **count clicks automatically**, then redirect to your CTA URL.
- Impressions/visits are entered manually from your platform analytics.
- Optional GA4 / Search Console IDs stored for integration.
- AI recommendations are computed **only from recorded numbers** — never invented.

## Hard business rules (enforced in code)

1. The connected website is the **only** product source — external marketplace
   URLs (Amazon/Flipkart/Myntra/…) are refused.
2. Products are never invented, purchased, listed or modified — the scanner is
   read-only and respects robots.txt and access restrictions.
3. Product images in creatives are the **real listing images**; AI-generated
   backgrounds are allowed but the product itself is never replaced or redrawn.
4. Prices, reviews, ratings, discounts and features are never fabricated;
   absent data is labeled unavailable.
5. API keys never reach the browser; credentials are masked everywhere.
6. Previously promoted products are remembered (default: 30-day no-repeat).
7. Every automated step has a manual fallback.

## Data & privacy

Runtime data lives in `data/` (gitignored): `db.json`, `secrets.json` (0600),
cached product images, generated posters/videos/audio and export bundles.

## Project structure

```
src/
├── app/                  # 12 dashboard pages + API routes + /r/ redirect
├── components/           # Sidebar, shared UI atoms, state hook
└── lib/
    ├── store.ts          # persistent JSON store + secrets + logging + usage tracking
    ├── scanner/          # robots.txt, sitemap, JSON-LD, HTML extraction
    ├── selection/        # daily selection agent + no-repeat memory
    ├── captions/         # 3-style caption composer + platform adaptation
    ├── posters/          # canvas poster renderer + 6 design styles
    ├── video/            # blueprint generator + FFmpeg assembly engine
    ├── providers/        # registry + fallback manager + text/image/video/voice
    ├── brain/            # CMIA reasoning core + configurable model registry
    ├── agents/           # CMIA orchestrator + agents A–H
    ├── memory/           # persistent marketing memory + real-data learnings
    ├── analytics/        # UTM, short links, click tracking, insights
    ├── automation/       # daily workflow runner
    └── zip.ts            # dependency-free ZIP builder for asset bundles
demo-site/                # local test website (products with Schema.org data)
```
