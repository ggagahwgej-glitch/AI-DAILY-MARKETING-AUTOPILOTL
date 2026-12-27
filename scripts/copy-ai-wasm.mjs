/**
 * Prebuild: everything the MIA Local Core runtime needs at run time that
 * webpack/file-tracing cannot see:
 *   1. ONNX Runtime WASM -> /public/ai (served from our own origin).
 *   2. Kokoro voice embeddings. kokoro-js ships ALL stock voices in
 *      node_modules/kokoro-js/voices/ (ground truth). Task-38: MIA's OWN
 *      signature voice — af_mia, a sweet young female ("Ladki ki surili awaaz")
 *      BLENDED by us from the open female voices (0.55 af_heart [A-grade] +
 *      0.25 af_nicole [soft] + 0.20 af_sky [young, bright]) — built
 *      deterministically on every build. af_bella stays as the safe fallback.
 *      postbuild-ai.mjs copies every voice into .next/server/voices/.
 */
import { copyFileSync, mkdirSync, readdirSync, existsSync, statSync, readFileSync, writeFileSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Task-40: Vercel restores the previous build's webpack cache — but the
// espeak-ng.js patch above modifies the file IN PLACE, so the restored cache
// still believes the OLD (unpatched) compiled module is valid and ships the
// broken chunk to the lambda ("a is not a function" during G2P init). Delete
// the webpack cache on every build so the patched blob is compiled fresh.
try {
  rmSync(join(root, '.next', 'cache'), { recursive: true, force: true });
  console.log('prepare-ai-runtime: .next/cache cleared (fresh webpack compile of patched espeak)');
} catch { /* nothing cached */ }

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

// 2) Voices — af_mia (our own signature blend) + af_bella (classic fallback).
const VOICE = 'af_mia';
const BLEND = [
  ['af_heart', 0.55],
  ['af_nicole', 0.25],
  ['af_sky', 0.2],
];
const VOICE_STRIDE = 510 * 256 * 4; // rows × style-dim × float32
const voicesDir = join(root, 'node_modules', 'kokoro-js', 'voices');
const outBin = join(voicesDir, `${VOICE}.bin`);

// 2a) Build af_mia — our own signature voice — from the shipped sweet voices.
if (!existsSync(outBin) || statSync(outBin).size < VOICE_STRIDE) {
  const srcPaths = BLEND.map(([n]) => join(voicesDir, `${n}.bin`));
  if (srcPaths.every((p) => existsSync(p) && statSync(p).size >= VOICE_STRIDE)) {
    const acc = new Float32Array(510 * 256);
    for (const [name, w] of BLEND) {
      const buf = readFileSync(join(voicesDir, `${name}.bin`));
      const f32 = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + VOICE_STRIDE));
      for (let i = 0; i < acc.length; i++) acc[i] += f32[i] * w;
    }
    mkdirSync(voicesDir, { recursive: true });
    writeFileSync(outBin, Buffer.from(acc.buffer.slice(0, VOICE_STRIDE)));
    console.log(`prepare-ai-runtime: ${VOICE}.bin BUILT (blend: ${BLEND.map(([n, w]) => `${n}×${w}`).join(' + ')})`);
  } else {
    console.warn(`prepare-ai-runtime: blend sources missing — ${VOICE}.bin not built`);
  }
}
if (existsSync(outBin) && statSync(outBin).size >= VOICE_STRIDE) {
  copyFileSync(outBin, join(dst, `${VOICE}.bin`));
  console.log(`prepare-ai-runtime: ${VOICE}.bin -> public/ai/`);
}

// 2b) af_bella — the classic fallback voice (also served from our statics).
const BELLA_BIN = join(voicesDir, 'af_bella.bin');
if (existsSync(BELLA_BIN) && statSync(BELLA_BIN).size >= VOICE_STRIDE) {
  copyFileSync(BELLA_BIN, join(dst, 'af_bella.bin'));
  console.log('prepare-ai-runtime: af_bella.bin -> public/ai/ (fallback)');
}

// 3) Task-40: eSpeak NG voice data (24 MB, incl. the HINDI voice) -> public/ai.
//    Our bilingual G2P (native Indian Hindi + perfect English) loads it at
//    runtime from our own origin via locateFile — see src/lib/voice/hinglishG2p.ts.
const ESPEAK_PKG = join(root, 'node_modules', '@echogarden', 'espeak-ng-emscripten');
// Task-40: PATCH the Emscripten blob so Next can BUNDLE it:
//   1. `import.meta.url` -> a literal URL (SWC's minifier cannot parse
//      import.meta in 'unknown' module mode, and webpack tries to resolve the
//      dead-code `new URL("espeak-ng.wasm", import.meta.url)` branch).
//   2. The module's own `Module['locateFile'] = function…` UNCONDITIONALLY
//      overwrites the locateFile config WE pass — change it to honour ours
//      first (that bug made the lambda look for espeak-ng.data next to the
//      wrong file and the G2P init hang forever).
const ESPEAK_JS = join(ESPEAK_PKG, 'espeak-ng.js');
if (existsSync(ESPEAK_JS)) {
  const raw = readFileSync(ESPEAK_JS, 'utf8');
  const patched = raw
    .replace(/import\.meta\.url/g, '"file:///tmp/espeak-ng/espeak-ng.mjs"')
    .replace("Module['locateFile'] = function (path, prefix)", "Module['locateFile'] = Module['locateFile'] || function (path, prefix)")
    // 3. webpack mis-compiles `await import("module")` (references a module id
    //    that does not exist in the server chunk) -> createRequire undefined ->
    //    "a is not a function" during G2P init. Replace it with a universal
    //    require that works in the bundled CJS chunk AND in dev.
    .replace('if(ENVIRONMENT_IS_NODE){const{createRequire}=await import("module");let dirname="file:///tmp/espeak-ng/espeak-ng.mjs";if(dirname.startsWith("data:")){dirname="/"}var require=createRequire(dirname)}',
             'var __miaReq=(typeof require==="function")?require:(typeof process!=="undefined"&&process.mainModule?process.mainModule.require.bind(process.mainModule):undefined);if(ENVIRONMENT_IS_NODE){var require=__miaReq}');
  if (patched !== raw) {
    writeFileSync(ESPEAK_JS, patched);
    console.log('prepare-ai-runtime: espeak-ng.js PATCHED (bundleable + locateFile config honored)');
  } else {
    console.log('prepare-ai-runtime: espeak-ng.js already patched');
  }
}
for (const [f, min] of [['espeak-ng.data', 20_000_000], ['espeak-ng.js', 400_000]]) {
  const srcPath = join(ESPEAK_PKG, f);
  if (existsSync(srcPath) && statSync(srcPath).size > min) {
    copyFileSync(srcPath, join(dst, f));
    console.log(`prepare-ai-runtime: ${f} -> public/ai/ (bilingual G2P — native Hindi)`);
  } else {
    console.warn(`prepare-ai-runtime: ${f} MISSING — bilingual G2P will fail at runtime!`);
  }
}

// 4) Copy ONLY the Indian Hindi female voice used as fallback (hf_beta) —
//    avoids bloating every Vercel deployment with 50+ unused audition voices.
const EXTRA_VOICES = ['hf_beta'];
let hf = 0;
for (const name of EXTRA_VOICES) {
  const f = `${name}.bin`;
  const srcVoice = join(voicesDir, f);
  if (existsSync(srcVoice) && !existsSync(join(dst, f))) {
    copyFileSync(srcVoice, join(dst, f));
    hf++;
  }
}
console.log(`prepare-ai-runtime: +${hf} fallback voice bin(s) -> public/ai/ (kept lean; skipped unused audition voices)`);
