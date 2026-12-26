# Task-30 Report — 90s Videos, Complete Voice, Fresh Products, Edit Variety, Bug Audit

Bhai, aapke 5 points — sab ho gaye, neeche proof ke saath. Live pack abhi ready hai.

## 1. Duration: ">1 min but <2 min" + "Complete voice ka video hona cahiye" ✅

- **Video: 94.3 seconds** (90s voice + 3.2s end card) — 1 min se zyada, 2 min se kam. `videoDurationSec: 94.3`, `errors: []`.
- **Voice: COMPLETE** — `voiceShape: "10 lines natural pace · complete voice 90.0s (worst tempo 0.78x)"`. Ab voice ko kaata nahi jaata — **video voice ke hisaab se lamba hota hai** (cap 118s). Script sync pad-only hai: slow karke ya silence bharke fit karta hai, kabhi trim nahi.
- `mixCheck: {meanDb: "-15.5", maxDb: "-0.6", ok: true}` — awaaz bilkul saaf hai video me (SFX −16..−22dB under voice, koi music nahi — copyright).

## 2. "Sabhi AI ko Supabase me rakhna" ✅

Har AI artifact hamare Supabase me durable hai (sirf Supabase storage me hi — serverless disk pe kuch nahi tika):
- **hookScript** (poora script + segments + "kya bilkul nahi" donts) → pack record
- **editPlan** (per-scene cuts/motion/text-anim/SFX directions) → pack record
- **voiceShape + voiceDurSec + scriptTimeline** (har line ka start/end grid) → pack record (naya add kiya)
- **Voice mp3, SFX wav, har scene clip, final video** → storage buckets (resume checkpoints bhi)
- **models/kokoro + secrets** → storage (already)
Isliye aaj render baar-baar ruka phir bhi sab safe raha — resume me sab Supabase se wapas mil gaya.

## 3. "Koi loop hole ya bugs?" — audit mila, sab fix kiye ✅

Real bugs mile the aur sab fix kar diye:

| Bug | Asar | Fix |
|---|---|---|
| Product rotation **ulta** chal raha tha (used-ids pehle aate the) | Same products baar-baar (2×EarthCraft + 2×MuscleBlaze ek pack me!) | Never-served queue first; jo video ban chuki woh kabhi repeat nahi |
| Same-day "lock" dirty selection ko bhi bachata tha | Aaj ke purane 5 force pe bhi wapas aa rahe the | Lock sirf CLEAN selection par lagega (5 alag brands, koi pehle bana hua nahi) |
| Brand check me "AGEasy Relief" vs "AGEasy" alag maana jaata tha | Ek hi brand ke 2 products | Brand field + name-first-word DONO check (weak words filter) |
| **Har resume pass voice phir se synthesize** karta tha (5-8 min) | Render scene 2 pe hamesha freeze | Resume pe voice Supabase se RESTORE hota hai, naya TTS nahi |
| Motion engine ka ffmpeg child timeout ke baad bhi zinda rehta tha | Poora lambda pass CPU pe ghiss jaata, scene 2/13 pe atak | Engine ab opt-in (`MOTION_ENGINE=1`); default = fast smooth Ken Burns |
| Lambda pass 300s vs scene render 200s+ | Checkpoint kabhi land nahi hota tha | Per-scene hard cap 110s + pass budget + cutout 25s cap |
| Voice file ka FIXED naam (`pack-<date>-voice.mp3`) | Purana audio cache se serve hota tha (silent video ka root cause) | Unique naam har generation (`pack-<date>-<ts>-voice.mp3`) |
| `mixCheck` guard (Task-28 se) | Silent video ab impossible | `meanDb/maxDb` har build me verify hota hai |

## 4. "Video edit ko alag kar do" ✅

- **Har scene ka apna cut/motion/text-anim/SFX** — `editForBeat(beat, sceneIndex, seed)` har pack ka apna `videoSeed(date, productIds)` use karta hai = same video dobara banega toh bhi edit same nahi.
- **Proof (3 alag runs, 3 alag edit plans):** run-A me "panda lamp reveal" (whip/pushIn/pop), run-B me "HRX fit test" (zoomPunch/slideR), final me "₹472 price drop emphasis" (glitch/slideL/slam) + typewriter + riser tak — transitions bhi zoomPunch/whip/glitch/slideR/slideL ghumte hain.
- AI Edit Director bhi live hai (`source: "ai"`) — scenes ko script ke hisaab se direction deta hai ("High energy hook, fast text slams matching voice intensity").

## 5. "Har baar alag" products ✅

- Rule: **jo product kabhi pack/promotion me aaya, woh queue ke sabse peeche** — pehle hamesha naye. Plus **1 brand = 1 product**, **1 category = 1 product** per pack.
- **Proof:** aaj subah galat picker ne 2×EarthCraft + 2×MuscleBlaze diye the. Abhi ka pack: **HRX · mCaffeine · MuscleBlaze · AGEasy · Fraganote** — 5 alag brands, 5 alag categories (Fashion, Beauty, Sports, Health, Fragrance). Kal ke pack me ye bhi nahi aayenge.
- Script bhi fresh features ke saath (100% knitted cotton ₹472, 15% Vitamin C, 30g protein+creatine, 6 speed levels, tiramisu/chocolate/vanilla notes) — sab real product facts se.

## Live pack (approval ke liye ready — AUTO-PUBLISH OFF hai)

- **94.3s vertical 9:16 video** with complete Hindi/Hinglish voice, punchy SFX, varied edits
- Daily Pack page se dekh sakte hain; publish sirf aapke approve karne par hoga (Task-22 rule unchanged)
- Baki open item: **Task-19** — 2 videos delete karne hain (`uJlsLICRhsY`, `puGviyUqRh8`) — YouTube scope abhi bhi kam hai. Publish page se YouTube dobara connect karein (full `youtube` permission), ya YouTube Studio se manually delete kar dein.

Deploy chain (aaj raat): `847bae10` → `54ee6ef1` → `c27f28d` → `78ca3e9` → `0e7adad` → `2bcf860` (live = `dpl_8ZMj…`).
