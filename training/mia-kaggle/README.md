# MIA DESI v2 — Free GPU Training (Kaggle / Colab)

Owner order (12-26): "Kahi free me GPU mile to waha MIA ko train karo."
Goal: apni KHUD ki Hindi female voice train karna — commercial-CLEAN dataset
(IIT Madras IndicTTS, CC-BY-4.0) par — taaki YouTube/IG/FB pe ZERO copyright
risk rahe aur kisi external company pe dependency na rahe.

## Free GPU kahan mila (Dec 2026 verified)
| Jagah | Free GPU | Limit |
|---|---|---|
| **Kaggle** (best) | T4 ×2 (16GB ×2) | **30 ghante/hafta**, 12h/session, 20GB output save — phone verify chahiye |
| Google Colab | T4 (mil jata hai) | Limits published nahi, ~12h max session |
| Kaggle TPU | TPU v3-8 | 20h/hafta (TTS ke liye GPU better) |

## Kaise chalana hai (2 raaste)

### Raasta 1 — Kaggle website se (5 minute, koi code nahi)
1. kaggle.com pe free account banao + **phone verify** karo (Settings → Phone Verification).
2. **Create → New Notebook** → File → Upload → `train_mia_piper.py` (ya New Notebook me iska content paste karo).
3. Right panel: **Accelerator → GPU T4 x2** · **Internet → On**.
4. **Save & Run All** dabao. Pehli baar 2-4 ghante me achhi voice ban jati hai.
5. Session 12h me kat jaye? Dobara Run All — script **checkpoint se resume** karta hai.
6. Output: `/kaggle/working/mia-desi-v2/mia-desi-v2.onnx` + `config.json` — download karo.

### Raasta 2 — App se automatic (abhi ban raha hai)
Voice page ke **"Free Voice Slots"** card me `KAGGLE_USERNAME` + `KAGGLE_KEY`
(kaggle.com → Settings → API → Create API Token) paste karo — agli round me
app khud training kernel push karega aur taiyaar ONNX khud utha lega.

## Train ho jane ke baad
`mia-desi-v2.onnx` + `config.json` mujhe do (ya voice page se upload) — main
ise MIA DESI engine me default bana dunga. Voice 100% hamari, 100% commercial-safe,
unlimited — koi quota nahi, koi company nahi.

## Notes
- Dataset: SPRINGLab/IndicTTS-Hindi (IIT Madras) — CC-BY-4.0 = commercial OK (attribution: "IndicTTS dataset, IIT Madras").
- Piper trainer: OHF-Voice/piper1-gpl (GPL engine, output audio par koi license nahi — output hamara hai).
- 30h/hafta quota: ek achhi female voice ~6-10 ghante me ban jati hai.
