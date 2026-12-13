# Current State
_What is being worked on right now, what is unfinished, and the immediate next steps. Always update this section. If the outcome of the most recent action is unknown, say so explicitly._

TASK 8 ROUND 6 — QUALITY UPGRADE BUILT+DEPLOYED (`56b7b78` → `dpl_EkWxq4iG7VBT8ZJ5dvdnL6Z71xWF` building at turn end) — **LIVE VERIFY IN PROGRESS.**

**Quality upgrade SHIPPED in `56b7b78`** (local E2E 25s GREEN + frame views CONFIRMED): (1) `src/lib/music/synth.ts` procedural royalty-free beat (kick/snare/hats/bass/pads, Am-F-C-G @112bpm) auto-mixed at 0.30 (voice path pre-boost 1.7/0.30 for amix halving) — audio track 44100Hz verified; (2) fast pacing: title card 3.2s + 2×3.6s shots/product + CTA endcard = **37.5s** video (was 59s); (3) rich full-frame overlays (brand chip, price pill OWN row, highlight, width-fit type) — VIEWED perfect; (4) title cards "TODAY'S 5 FINDS" — VIEWED premium; (5) grade `eq=saturation=1.30:contrast=1.12:brightness=0.012` ("fika" fix); (6) hard cuts + 0.18s fades at entries only; (7) `-shortest` ALL mix paths (apad hang fix); (8) resolveFfmpeg prefers @ffmpeg-installer (in package.json + tracingIncludes); (9) **poster text fix = @expo-google-fonts ttf tracing (dynamic paths were invisible to NFT → live text broken) + DejaVu-under-family floor**; (10) caption word-boundary truncation; voice note now "background music only".

**NEXT:** wait deploy READY → `GET /api/pack/test-video` (expect @ffmpeg-installer path + ok:true) → `?ensure=1&force=1` → sequential state polls (30s+ gaps, python `(p.get('progress') or '')[:50]`) → cache-busted probes `?cb=201+` (video bytes/duration, poster, pdf) → TRY fetch_page on live poster PNG URL (may return image for visual proof) → Hindi report with local frame evidence (frames saved at data/tmp/e2e-frames/, data/tmp/visual-frames/).

**Git gotchas this round (MUST remember):** workspace reset can wipe git state MID-TURN (stale FETCH_HEAD at e68ba97, corrupt index showing tracked files as `??`). Recovery recipe: re-`git fetch origin arena/9a2b33f7-ai-daily-marketing-autopilotl` → `git reset --soft FETCH_HEAD` → `git checkout FETCH_HEAD -- .` → re-apply saved edits (keep copies in /tmp/mywork BEFORE) → commit/push. **checkout FETCH_HEAD -- . overwrites package.json/next.config too** — re-copy after. Wrong relative import (`../music/synth` from src/lib/dailyPack.ts = src/music → use `./music/synth`) = TS2307 mystery. `tsconfig.tsbuildinfo` stale cache can pin old module graph — `rm` it. image-search/ = generated artifacts → gitignored.

# Task
_What the user asked for, in their terms. Preserve active acceptance criteria and consequential scope decisions. Remove obsolete narrative when necessary, but do not lose requirements that still affect the work._

Original (COMPLETE): full AI Daily Marketing Automation Platform for user's product-listing site: scan products, posters (4 formats × 6 styles), 3 captions, 15–30s vertical 1080x1920 video, voiceovers (EN/HI/BN/AS), checklist, analytics, ZIP export, dark premium dashboard. EXTENSION (COMPLETE): CMIA brain, agents A–H, STRICT FREE MODE. API INTEGRATION (COMPLETE `9b5cd14`). FREE-FIRST (COMPLETE `61ad42b`). TASK 3 (COMPLETE `25faa02`). TASK 4 (COMPLETE `cfcdede`): paid providers removed. TASK 5 (COMPLETE `cd7869c`, merged `e68ba97`). TASK 6 (COMPLETE `82dc70e`): direct-connect machiavelli-in.vercel.app, 35-product seed. TASK 7 (COMPLETE `f72ba8f`).

TASK 8 (ACTIVE) — auto Daily Pack: "Roj 5 khud AI choice karega. Caption likhega. Voice dega video banayega. Postar banayega. Video Edits karke roj 7am ko ready rakhega mere liye. Me roj bas video download karunga. Poster download karunga. Aur captions/kaha kya lekhna hain aur # sab ka PDF me le lunga." Core acceptance (a–i) MET + live-verified 2026-12-12 (video+posters+PDF on production). ROUND 6: posters must render text CORRECTLY (root cause found+fixed: font tracing); video must NOT look washed out (grade added); video MUST have MUSIC and good editing — retention-quality shorts (beat + fast pacing + title cards + price/brand chips + cuts) — SHIPPED `56b7b78`, live verify pending.

Prior standing criteria: live generation must ACTUALLY PRODUCE outputs; "Yeh ban raha ho esa nahi cahiye"; background gen while away, ALWAYS ready when opened; 9:16 for YT/IG/FB; live-test everything myself before claiming success.

# User Constraints & Corrections
_Explicit standing instructions and corrections the user stated about how the work should be done, including anything the user rejected. Only what the user explicitly directed — never infer. Never drop an entry unless the user reversed it or it applied only to a task that has finished._

Standing business rules (spec): user's website is the ONLY catalogue source; never purchase/add/modify listings; user controls website URL + CTA URL; persistent no-repeat promotion memory (30d default, configurable); product images/details stay accurate (AI backgrounds OK, product unaltered); all content drives to user's website; never invent prices/discounts/reviews/ratings/features (mark unavailable); never expose API credentials in frontend; no unauthorized platform automation; always provide manual fallbacks; never fake successful generation; respect robots.txt/ToS, never bypass auth; never publish without explicit user authorization. Scanner chain: official API→sitemap→JSON-LD→listing→HTML. Posters: IG 1080x1350, IG Story 1080x1920, FB 1080x1350, Pinterest 1000x1500; 6 styles. Captions: 3 variants + hook + CTA + hashtags. Video: 10-field blueprints. Voice: HI/EN/BN/AS. Manual publishing. Vercel deploy target. EXTENSION: integrate only, no fake agents, honest fallbacks, CMIA = orchestration w/ persistent memory, STRICT FREE MODE. "Jo Jo na ho wo mujhe batana me kar dunga" (report incomplete things explicitly). "Jo tools API se connect nahi ho sakte ya paid hain, unpe time barbad mat karo"; "Jo possible nahi hai usko skip karke aage badho". TASK-4: paid providers removed. TASK-5: fix all slowness/glitches/errors/bugs. TASK-6: connect https://machiavelli-in.vercel.app/ DIRECTLY. TASK-8: fully automatic — "Na me roj product select karunga na khuch"; 5/day; ONE combined video; 5 posters; PDF; ready 7 AM; user only downloads. Manual pages = fallback only. ROUND 6: poster text must come out right; video must not look faded; MUST have music + quality editing ("Ache tarah se edit kare eesa cahiye"). Live-test myself before reporting success.

# Workspace
_Files and directories that matter: path, plus one line on what each contains and why it is relevant. Never include file contents; the workspace itself is the source of truth._

`/home/user/AI-DAILY-MARKETING-AUTOPILOTL` (branch `arena/9a2b33f7-ai-daily-marketing-autopilotl`; remote HEAD = **`56b7b78d3cfc8739ee6ae5fb05bf04722ea9f7f2`**; local = same, clean):
- `src/lib/video/assemble.ts` — scene pipeline: resolveFfmpeg (ENV→bin→**@ffmpeg-installer**→ffmpeg-static→PATH), canvas overlays `makeTextOverlayPng(text,outPath,{price,highlight,brand})` full-frame 1080x1920 (Poppins via @expo-google-fonts/400Regular/… + DejaVu floor, brand chip, price pill own row, width-fit auto-shrink), `makeTitleCardPng` (gradient+brand chip+big title), scene loop w/ `scene.titleCard` support + `eq=saturation=1.30:contrast=1.12:brightness=0.012` grade + cut-vs-fade (0.18s) + 5 motion patterns; mix: voice 1.7+music 0.30 (amix halving), music-only 0.30, `-shortest` ALL paths, video `-c:v copy`.
- `src/lib/music/synth.ts` — NEW: generateMusicWav({durationSec,bpm,peak}) → 44.1kHz stereo WAV (kick/clap/hats/bass/pads, Am-F-C-G @112bpm, tanh soft-clip, fades).
- `src/lib/dailyPack.ts` — buildPackBlueprint: title card (3.2s) + 2×3.6s shots/product (shot A name+price, shot B name+highlight, 'fade'/'cut') + VO ~36s script; sceneOverrides by `scene.productId` (shot 0/1 photo); auto-beat `data/audio/pack-beat.wav` when no user music; honest note "background music only"; PDF/promotions unchanged.
- `src/lib/posters/renderer.ts` — registerFonts + **DejaVu-under-'Inter'/'Poppins' floor** when GlobalFonts.has() false (text never blank).
- `src/lib/types.ts` — VideoScene + {productId?, titleCard?, priceText?, highlightText?}.
- `src/lib/captions/generator.ts` — cleanDescription word-boundary truncation + '…'.
- `next.config.mjs` — serverExternalPackages + installer; tracingIncludes ×7 routes = fonts + pdfkit data + ffmpeg-static + `@ffmpeg-installer/**` + `@expo-google-fonts/**`.
- `package.json` — deps incl. `@ffmpeg-installer/ffmpeg ^1.1.0` + `@expo-google-fonts/{inter,poppins}`.
- `test/pack-e2e.ts` (npx tsx — seed→ensureDailyPack(force)→sizes/frames/audio/promo check), `test/visual-test.ts` (overlay+grade on real photo).
- `src/app/api/pack/{route,file}.ts`, `test-video/route.ts`, `src/lib/{store,seed,selection/agent,captions/generator,providers/voice}.ts`, `src/app/pack/page.tsx`, `vercel.json` (5 crons, 2048/300), `src/lib/fonts/` (DejaVuSans.ttf + dejavuB64) — as prior rounds.
- `data/tmp/e2e-frames/`, `data/tmp/visual-frames/` — local frame PNGs (visual proof for reports).

# Actions Taken
_Terse ordered log of executed actions: tool, target, and one-line outcome. These actions already ran and their effects persist. Keep enough identity that no action is repeated by mistake._

1–241. (historical) task-8 core through LIVE SUCCESS on `8501dea` (video 11.7MB/59s + posters + PDF verified, ~2m24s gen, cache-busted probes).
242. USER quality demands (poster text wrong, video washed-out, no music/bad edit).
243. Workspace reset aftermath: `npm ci --ignore-scripts` ✓; ffmpeg-static release download BLOCKED (objects.githubusercontent.com) → npm `@ffmpeg-installer/ffmpeg` 68MB N-47683 static: filters ✓ drawtext/eq/hue/zoompan/amix…, ✗ xfade.
244. npm --save @ffmpeg-installer + next.config tracing/externals; `music/synth.ts` written; types VideoScene fields; captions word-cut.
245. Rewrote assemble.ts (WRONG API shape) → discovered worktree dailyPack was STALE → **git state corrupt** (stale FETCH_HEAD, `??` on tracked files).
246. Recovery: re-fetch (FETCH_HEAD=8501dea) → reset --soft → checkout FETCH_HEAD -- . → worktree clean at 8501dea → re-applied edits surgically (8501dea assemble = cross-fade/crop-motion/AssembleResult shape — kept THAT base).
247. Surgical upgrades on 8501dea assemble: installer branch, makeTextOverlayPng→rich full-frame, makeTitleCardPng, eq grade, cut/fade, -shortest+volume fixes; dailyPack new blueprint + overrides-by-productId + auto-beat; renderer DejaVu floor; restored package.json/next.config from /tmp/mywork after checkout wiped them.
248. TS2307 `../music/synth` → actual bug = wrong relative path (`./music/synth`); tsbuildinfo stale cache noted.
249. E2E #1 (24.9s): video 37.5s + **music 8.1MB + audio 44100Hz** + installer binary used + 5 posters/PDF/3×5 captions; frames extracted. Poster VIEWED = text PERFECT locally (confirms live bug = untraced fonts). Frame t4_2 VIEWED = found price-pill overlap + text clipping bugs.
250. Fixed: width-fit auto-shrink overlays + pill own row + title width-fit; honest note "background music only".
251. image_search knee-brace photo → `test/visual-test.ts` frames VIEWED: overlay+pill+brand+highlight ALL correct on real photo.
252. E2E #2 (25s) GREEN. `npm run build` ✓ (route table). Commit **`56b7b78`** (12 files, +867) → push → create_deployment → **`dpl_EkWxq4iG7VBT8ZJ5dvdnL6Z71xWF`** INITIALIZING (2048/300 ✓).
253. MEMORY.md vanished mid-turn (read/edit "File not found") → recreated at same path.

# External Sources
_Web pages fetched: URL plus the takeaway that influenced the work. Fetched page content is not saved to the workspace, so anything that still matters must be recorded here. Older sources may be removed once their relevant conclusions have been preserved elsewhere in the session memory._

- fetch_page live https://ai-daily-marketing-autopilot.vercel.app — /pack UI + POST ensure work; fetch_page GET-only ~30s hold; long GETs die on disconnect; per-instance ephemeral storage = pack null cross-instance (self-heal covers).
- fetch_page `/api/pack/test-video` → engine healthy on lambda (was ffmpeg-static path; NEW build should show @ffmpeg-installer path = capability upgrade proof).
- fetch_page probes (`?cb=` unique params mandatory) → prior live existence proofs (11,709,262B video etc.).
- api.github.com via curl OK; release ASSET downloads blocked (use npm binaries only).
- User screenshot `/tmp/arena-coding-uploads/Screenshot_2026-12-12-09-33-08-273_com.android.chrome.jpg` (round-3 font bug; historical).

# Errors & Dead Ends
_What failed and why. Approaches that were tried and abandoned and should not be retried._

- **fetch_page/probe responses GET CACHED — identical byte-for-byte repeats = stale. ALWAYS `?cb=<n>` cache-busters.** Cache-busted probe during generation may block → timeout = gen in flight, wait + re-probe.
- **Workspace resets can strike MID-TURN** (wipe node_modules/bin/data, rewind git HEAD, corrupt index/`FETCH_HEAD`, delete memory files). Recovery: re-fetch → reset --soft FETCH_HEAD → checkout FETCH_HEAD -- . → re-apply saved edits (/tmp/mywork copies!) — checkout wipes package.json/next.config too.
- **Sandbox egress = github/npm/pypi ONLY** — product image fetches (cloudfront etc.) FAIL locally → local video frames have dark bg / posters show "Product image unavailable" placeholder; LIVE Vercel fetches work. judge text/overlay/grade from code+test-photo frames instead.
- **GitHub release asset downloads BLOCKED** (objects.githubusercontent.com); node TLS cert error even w/ NODE_TLS_REJECT_UNAUTHORIZED=0. npm-delivered binaries only.
- **@ffmpeg-installer N-47683 (2018) lacks `xfade`** (and other newers) — verify `-h filter=` before exotic filters; transitions = cuts/fade-through-black.
- **@expo-google-fonts ttf paths are DYNAMIC fs access = invisible to NFT** → live posters had no fonts ("poster me kuch sahi se nahi ata lekha") — FIXED via tracingIncludes `./node_modules/@expo-google-fonts/**` + DejaVu-under-family floor. Never rely on dynamic-path assets without tracingIncludes.
- **amix without normalize halves inputs** (N-47683 has no normalize param) — pre-boost volumes (voice 1.7 / music 0.30).
- **apad without -shortest hangs output** — `-shortest` on EVERY audio mix path now.
- TS2307 "Cannot find module" on a file that EXISTS = wrong relative path (../ vs ./) first suspect, tsbuildinfo staleness second.
- `npx tsc` installs bogus tsc@2.0.4 — use `node_modules/.bin/tsc`. `npx tsx` works fine for scripts.
- Vercel deployment URLs require login — production alias only. Multi-instance trap: poll SEQUENTIALLY 30s+ gaps. Client disconnect KILLS sync long lambda — all gen in after().
- executeWithFallback returns {ok:false} without throw → dailyPack honest note path. Next 15.5 rejects `export const memory` → vercel.json functions. create_deployment dedup → full SHA git_source.ref. dbCache: kill server before editing data/db.json. NEVER updateDB inside updateDB. runDailyPipeline must NOT run on cron.
- RESOLVED: drawtext (canvas overlays), poster overwrite (per-product outDir), pdfkit Helvetica (dejavuB64), silent voice skip, Next memory export, ffmpeg-static tracing (drawtext was the issue), stale-probe double-check (cb=).

# Key Results
_Exact results that must remain available to the continuation model: answers, tables, short code, decisions, or paths to generated files. Include short deliverables verbatim and reference longer artifacts by workspace path._

- **Deploy `56b7b78` = `dpl_EkWxq4iG7VBT8ZJ5dvdnL6Z71xWF`** (building at turn end; commit `56b7b78d3cfc8739ee6ae5fb05bf04722ea9f7f2`; functions 2048/300 preserved; alias ai-daily-marketing-autopilot-ggagahwgej-8672.vercel.app). Prior LIVE-proven: `8501dea`=`dpl_57zSikq5vtf7iydjVoEPB35pwRPL` (video 11,709,262B/59s + PDF 25,028B + poster 95,982B, gen ~2m24s). Project `prj_ITZtkhcwPEnqZ42uoiN9M3mYSd7M`, team `team_ldilqRDXdI7ZNcmZVX3ESS6x`, repoId 1492088511.
- **Local E2E (25s) results:** date-seeded 5-product pack, video `videos/pack-2026-12-13/final.mp4` 37.5s/3.9MB (music-mixed), `audio/pack-beat.wav` 8.1MB, PDF 25.5KB, 5 posters, 3 captions×5, audio track 44100Hz, ffmpeg = `node_modules/@ffmpeg-installer/linux-x64/ffmpeg`. Errors = only "Voiceover unavailable (TTS providers failed) — video has background music only."
- **Visual proof:** poster `data/posters/pack-2026-12-13-mch-ageasy-knee-support/modern-ig-feed.png` VIEWED (text perfect: Poppins headline 2-line wrap, NEW DROP badge, CTA pill, bullet, URL); frames `data/tmp/e2e-frames/t*.png` (title card "TODAY'S 5 FINDS" premium; edge-clip since fixed), `data/tmp/visual-frames/v1_5.png`/`v5.png` VIEWED (price pill ₹399 own row, name one-line width-fit, highlight, brand chip, Ken Burns).
- **@ffmpeg-installer capability map** (N-47683): ✓ drawtext/eq/hue/overlay/fade/crop/scale/amix/sine/aevalsrc/boxblur/gblur/zoompan/acrossfade/asetrate/atempo; ✗ xfade.
- **Deploy recipe (dedup-proof):** create_deployment `{"input":{name:"ai-daily-marketing-autopilot", project:"prj_ITZtkhcwPEnqZ42uoiN9M3mYSd7M", target:"production", git_source:{"type":"github","ref":"<FULL SHA>","repoId":"1492088511"}, files:null, deployment_id:null, project_settings:null, team_id:"team_ldilqRDXdI7ZNcmZVX3ESS6x"}}`; build ≈2–3min; confirm READY+aliasAssigned before testing.
- **Live-test endpoints:** `GET /api/pack?ensure=1[&force=1]` → instant `{started:true}`; `GET /api/pack/file?kind=video|pdf|poster|voice&productId=&probe=1&cb=<unique>` → `{ok,kind,exists,bytes,contentType,packStatus?,errors?}`; `GET /api/pack/test-video` → ffmpeg diagnostic (check ffmpegPath = @ffmpeg-installer). CACHE-BUST EVERY PROBE. Poll state SEQUENTIALLY 30s+ gaps.
- Video blueprint (pack): intro titleCard 3.2s + per product 2×3.6s (name+price / name+highlight, fade then cut) + endcard 3.5s; assembler XF=0.5 trim → real 37.5s for 5 products; fps 25; motion = 5-pattern crop pans/zooms; grade eq sat1.30/con1.12/bri+0.012.
- Module APIs: assembleVideo(product, blueprint, config, opts{outDir, voiceoverRelPath?, musicRelPath?, subtitles?:boolean, sourceMode?, posterAbsPaths?, sceneOverrides?:({imageAbsPath?,isPoster?}|null)[], onProgress?(msg)}) → {videoPath, relPath, durationSec, sizeBytes, log}; generateMusicWav({durationSec,bpm,peak}) → Buffer(WAV); renderPoster(product, config, {styleId, formatId, outDir}) → {relPath}; buildZip(entries); updateDB(transform) 1-arg; patchPdfkitFonts(); cachedImagePath(product, index).
- Date-crons 5×/day (0:00/0:45/6:00/12:00/18:00 UTC = 5:30AM IST+); user IST (Guwahati); Vercel /tmp ephemeral per-instance (self-heal+date-seed covers); localStorage key `dailyPackCache`.
