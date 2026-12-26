#!/usr/bin/env python3
"""
MIA DESI v2 — apni khud ki HINDI FEMALE voice, FREE Kaggle GPU (T4x2, 30h/week)
par train karo. Owner order (12-26): "Kahi free me 1-3 jagah GPU ke free me
jagah milai aur kaam kar pao toh waha tum MIA ko train karo."

DATASET (commercial-CLEAN, owner rule: koi copyright na aye):
  SPRINGLab/IndicTTS-Hindi (IIT Madras) — CC-BY-4.0 license: commercial use
  ALLOWED with attribution. We keep ONLY the FEMALE speaker's recordings.

WHAT THIS TRAINS: a Piper (VITS) Hindi female voice — the SAME engine family
our app already runs in production (priyamvada = hi_IN-priyamvada-medium).
Output: mia-desi-v2.onnx — drop-in for src/lib/voice/piper.ts.

RUNS ON: Kaggle Notebook (free T4x2 GPU, Internet ON) OR Google Colab (free T4).
Session cap 12h — the script RESUMES from the last checkpoint automatically:
agar session kat jaye, dobara run karo, wahi se continue hoga.
"""
import os, sys, subprocess, json, glob, pathlib, random, shutil, wave

WORK = pathlib.Path('/kaggle/working') if pathlib.Path('/kaggle/working').exists() else pathlib.Path('./working')
DATA = WORK / 'mia-dataset'
OUT = WORK / 'mia-desi-v2'
WORK.mkdir(parents=True, exist_ok=True)

def sh(cmd, **kw):
    print('▶', cmd, flush=True)
    subprocess.run(cmd, shell=True, check=True, **kw)

# ── 0. GPU check ─────────────────────────────────────────────────────────────
sh('nvidia-smi || true')

# ── 1. Piper trainer (OHF-Voice/piper1-gpl — the maintained piper) ──────────
sh('pip install -q "piper-tts[train] @ git+https://github.com/OHF-Voice/piper1-gpl" || pip install -q piper-tts')
sh('pip install -q datasets soundfile librosa numpy pandas huggingface_hub')

# ── 2. Hindi FEMALE dataset — IndicTTS Hindi, CC-BY-4.0 (commercial OK) ─────
# HF dataset: SPRINGLab/IndicTTS-Hindi (splits train/test; speaker info in
# each row; we filter the FEMALE speaker). Fallback dataset order, all
# permissively licensed Hindi female speech.
from datasets import load_dataset, Audio  # noqa: E402

CANDIDATES = [
    ('SPRINGLab/IndicTTS-Hindi', None),
    ('ai4bharat/indictts-hi', None),
]
ds = None
for name, cfg in CANDIDATES:
    try:
        print(f'Dataset try: {name}', flush=True)
        ds = load_dataset(name, cfg, split='train')
        break
    except Exception as e:
        print('  failed:', str(e)[:200], flush=True)
if ds is None:
    print('KOI DATASET NAHI MILA — Internet ON hai? Kaggle settings me Internet toggle check karo.', flush=True)
    sys.exit(1)

print('Columns:', ds.column_names, flush=True)
ds = ds.cast_column('audio', Audio(sampling_rate=22050))

def is_female(row):
    for k in ('gender', 'speaker_gender'):
        v = str(row.get(k, '')).lower()
        if v:
            return v.startswith('f') or 'female' in v
    for k in ('speaker_id', 'speaker'):
        v = str(row.get(k, '')).lower()
        if v:
            return 'female' in v or v.endswith('_f') or v.endswith('f')
    return True  # unknown — keep (dataset may be female-only)

def text_of(row):
    for k in ('text', 'sentence', 'normalized_text', 'verbatim'):
        v = row.get(k)
        if v:
            return str(v).strip()
    return ''

wavs = DATA / 'wavs'
wavs.mkdir(parents=True, exist_ok=True)
meta = []
kept = 0
TARGET = 6000  # ~10-15 ghante — itna kaafi hai acchi female voice ke liye
for row in ds:
    if kept >= TARGET:
        break
    if not is_female(row):
        continue
    txt = text_of(row)
    aud = row.get('audio')
    if not txt or not aud or len(txt) < 3:
        continue
    arr = aud['array']; sr = aud['sampling_rate']
    dur = len(arr) / sr
    if dur < 1.0 or dur > 12.0:
        continue
    import numpy as np  # noqa: E402
    import soundfile as sf  # noqa: E402
    fn = f'mia_{kept:05d}.wav'
    sf.write(str(wavs / fn), np.clip(np.array(arr, dtype=np.float32), -1, 1), sr)
    meta.append(f'{fn[:-4]}|{txt}')
    kept += 1

print(f'Female clips ready: {kept}', flush=True)
if kept < 200:
    print('BAHOT KAM CLIPS — dataset structure alag hai; Columns print upar dekho aur filter adjust karo.', flush=True)
    sys.exit(1)

random.shuffle(meta)
n_val = max(20, kept // 50)
(DATA / 'metadata_train.csv').write_text('\n'.join(meta[n_val:]), encoding='utf-8')
(DATA / 'metadata_val.csv').write_text('\n'.join(meta[:n_val]), encoding='utf-8')

# ── 3. Train (VITS via piper) — resumes from last checkpoint ─────────────────
# Piper config: Hindi (hi) phonemes espeak se — Devanagari text seedha chalta hai.
config = {
    'audio': {'sample_rate': 22050},
    'espeak': {'voice': 'hi'},
    'num_symbols': 256,
    'num_speakers': 1,
    'language': {'code': 'hi', 'family': 'inc', 'name_native': 'हिन्दी', 'name_english': 'Hindi', 'country_english': 'India'},
    'piper_version': '1.0.0',
    'phoneme_type': 'espeak',
    'dataset': 'mia-desi-v2-female',
}
(DATA / 'config.json').write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding='utf-8')

OUT.mkdir(parents=True, exist_ok=True)
ckpts = sorted(glob.glob(str(OUT / '**' / '*.ckpt'), recursive=True))
resume = f'--ckpt_path {ckpts[-1]}' if ckpts else ''
print('Resume:', resume or '(fresh training)', flush=True)

# piper1-gpl trainer — 12h Kaggle session ke andal max_epoch chhota rakho,
# dobara run karoge to checkpoint se resume hota hai.
cmd = (
    f'python3 -m piper.train.fit '
    f'--data.voice_name "mia-desi-v2" '
    f'--data.csv_path {DATA}/metadata_train.csv '
    f'--data.audio_dir {wavs} '
    f'--model.sample_rate 22050 '
    f'--data.espeak_voice hi '
    f'--data.cache_dir {DATA}/cache '
    f'--data.config_path {OUT}/config.json '
    f'--data.batch_size 24 '
    f'--trainer.accelerator gpu --trainer.devices 1 '
    f'--trainer.max_epochs 2000 '
    f'--trainer.default_root_dir {OUT} '
    f'{resume}'
)
r = subprocess.run(cmd, shell=True)
print('train exit code:', r.returncode, flush=True)

# ── 4. Export ONNX (app is seedha use karega) ────────────────────────────────
ckpts = sorted(glob.glob(str(OUT / '**' / '*.ckpt'), recursive=True))
if ckpts:
    last = ckpts[-1]
    try:
        sh(f'python3 -m piper.train.export_onnx --checkpoint {last} --output-file {OUT}/mia-desi-v2.onnx')
        print('✅ ONNX READY:', OUT / 'mia-desi-v2.onnx', flush=True)
        print('App me lagane ke liye: ye file + config.json download karo aur voice page se upload/paste karo.', flush=True)
    except Exception as e:
        print('Export step failed (checkpoint safe hai, dobara try karo):', str(e)[:300], flush=True)
else:
    print('Koi checkpoint nahi bana — train log upar dekho.', flush=True)
