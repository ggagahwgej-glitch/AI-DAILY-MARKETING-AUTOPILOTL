# AI Daily Marketing Autopilot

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
4. **Generates marketing creatives** — posters, captions, video blueprints,
   voiceovers and a final vertical video — using the **real product image and
   real product data only**. Nothing is ever invented: missing fields are marked
   *unavailable*, never faked.
5. **Prepares publishing** — platform-optimized captions, tracked UTM/short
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
- Server-side secret storage (`data/secrets.json`, mode 0600, masked in UI)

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
| AI Providers | Provider cards, masked API keys, fallback ordering, honest access notes, manual fallbacks |
| Publishing Checklist | Daily checklist, asset downloads, ZIP bundle, tracked links, mark-as-published |
| Analytics | UTM builder, short-link click tracking, manual metrics, GA4/GSC config, AI insights |
| Settings | Automation toggles, no-repeat window, generation defaults, cron endpoint |

## Multi-provider AI architecture

Every asset type runs through a **priority-ordered fallback chain** ending in an
always-available local/manual engine. Providers without keys are skipped with an
explicit status — the app **never fakes successful generation**.

| Chain | Providers |
|---|---|
| Text | Gemini → OpenAI-compatible → **Local Template Composer (offline)** |
| Image | Google Imagen → Ideogram → Adobe Firefly → **Built-in Poster Renderer (offline)** |
| Video | Google Veo → PixVerse → Kling → Vidu → **FFmpeg Slideshow (offline)** |
| Voice | ElevenLabs → TTSMaker → Azure Speech → **Script + manual recording upload** |

Configure keys in **AI Providers** (stored server-side only, shown masked) or in
`.env.local` (see `.env.example`). If a service has no accessible API, the UI
offers a button to open its official website and upload the generated result.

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
├── app/                  # 11 dashboard pages + API routes + /r/ redirect
├── components/           # Sidebar, shared UI atoms, state hook
└── lib/
    ├── store.ts          # persistent JSON store + secrets + logging
    ├── scanner/          # robots.txt, sitemap, JSON-LD, HTML extraction
    ├── selection/        # daily selection agent + no-repeat memory
    ├── captions/         # 3-style caption composer + platform adaptation
    ├── posters/          # canvas poster renderer + 6 design styles
    ├── video/            # blueprint generator + FFmpeg assembly engine
    ├── providers/        # registry + fallback manager + text/image/video/voice
    ├── analytics/        # UTM, short links, click tracking, insights
    ├── automation/       # daily workflow runner
    └── zip.ts            # dependency-free ZIP builder for asset bundles
demo-site/                # local test website (products with Schema.org data)
```
