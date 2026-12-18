/**
 * Prebuild: everything the MIA Local Core runtime needs at run time that
 * webpack/file-tracing cannot see:
 *   1. ONNX Runtime WASM -> /public/ai (served from our own origin).
 *   2. The Kokoro voice embedding for the ONE pack voice (af_bella) extracted
 *      from the open voices-v1.0.bin (downloaded once from the Kokoro-ONNX
 *      GitHub release, cached in models/) into node_modules/kokoro-js/voices/,
 *      where kokoro-js's Node fs loader looks for it. postbuild-ai.mjs copies
 *      it into .next/server/voices/ so the bundled runtime finds it.
 */
import { copyFileSync, mkdirSync, readdirSync, existsSync, statSync, openSync, readSync, closeSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// 1) ORT wasm -> public/ai
const src = join(root, 'node_modules', 'onnxruntime-web', 'dist');
const dst = join(root, 'public', 'ai');
mkdirSync(dst, { recursive: true });
let copied = 0;
for (const f of readdirSync(src)) {
  if (f === 'ort-wasm-simd-threaded.wasm' || f === 'ort-wasm-simd.wasm') {
    copyFileSync(join(src, f), join(dst, f));
    copied++;
  }
}
console.log(`prepare-ai-runtime: ${copied} wasm file(s) -> public/ai`);

// 2) Kokoro voice embedding for the pack voice. kokoro-js ships all voices in
//    node_modules/kokoro-js/voices/ — use the package's own file when present
//    (ground truth). Only if a pruned install lacks it do we download the open
//    voices-v1.0.bin and extract the canonical slice.
const VOICE = 'af_bella';
const VOICE_INDEX = 3; // canonical Kokoro voice order (af_heart, af_alloy, af_aoede, af_bella, …)
const VOICE_STRIDE = 510 * 256 * 4; // rows × style-dim × float32
const VOICES_BIN_URL =
  'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.0.bin';

const voicesDir = join(root, 'node_modules', 'kokoro-js', 'voices');
const outBin = join(voicesDir, `${VOICE}.bin`);
if (existsSync(outBin) && statSync(outBin).size >= VOICE_STRIDE) {
  console.log(`prepare-ai-runtime: ${VOICE}.bin already shipped with kokoro-js ✓`);
  // Serve it from our own statics — the bundled runtime fetches it here.
  copyFileSync(outBin, join(dst, `${VOICE}.bin`));
  console.log(`prepare-ai-runtime: ${VOICE}.bin -> public/ai/`);
} else {
  const models = join(root, 'models');
  mkdirSync(models, { recursive: true });
  const binPath = join(models, 'voices-v1.0.bin');
  if (!existsSync(binPath) || statSync(binPath).size < VOICE_STRIDE) {
    console.log('prepare-ai-runtime: downloading voices-v1.0.bin …');
    try {
      const res = await fetch(VOICES_BIN_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      writeFileSync(binPath, Buffer.from(await res.arrayBuffer()));
    } catch (err) {
      // Non-fatal: offline/dev builds proceed without the local-core voice; the
      // runtime falls back to the network engines. Build machines (Vercel) have
      // network access and will fetch it.
      console.warn(`prepare-ai-runtime: voices download skipped (${err})`);
      process.exit(0);
    }
  }
  const fd = openSync(binPath, 'r');
  const slice = Buffer.alloc(VOICE_STRIDE);
  readSync(fd, slice, 0, VOICE_STRIDE, VOICE_INDEX * VOICE_STRIDE);
  closeSync(fd);
  mkdirSync(voicesDir, { recursive: true });
  writeFileSync(outBin, slice);
  copyFileSync(outBin, join(dst, `${VOICE}.bin`));
  console.log(`prepare-ai-runtime: ${VOICE}.bin (${slice.length}B) -> node_modules/kokoro-js/voices/ + public/ai/`);
}
