/**
 * Postbuild: copy ONLY the active Kokoro voice embeddings into
 * .next/server/voices/ (avoids duplicating 50+ unused audition voices into
 * every Vercel serverless bundle).
 */
import { copyFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'node_modules', 'kokoro-js', 'voices');
const to = join(root, '.next', 'server', 'voices');
if (!existsSync(from)) {
  console.log('postbuild-ai: no voices dir (prepare-ai-runtime should have created one)');
  process.exit(0);
}
const KEEP_VOICES = ['af_mia.bin', 'af_bella.bin', 'hf_beta.bin'];
mkdirSync(to, { recursive: true });
let n = 0;
for (const f of KEEP_VOICES) {
  const src = join(from, f);
  if (existsSync(src)) {
    copyFileSync(src, join(to, f));
    n++;
  }
}
console.log(`postbuild-ai: ${n} active voice file(s) -> .next/server/voices/ (skipped unused audition voices)`);

// Task-40: eSpeak NG runtime (JS blob + 24 MB voice data, incl. Hindi) ->
// .next/server/espeak/ — loaded at runtime by absolute path from
// src/lib/voice/hinglishG2p.ts (webpack/SWC cannot digest the Emscripten blob,
// so it is never bundled — this copy is how it reaches the lambda).
const espeakDir = join(root, '.next', 'server', 'espeak');
const espeakPkg = join(root, 'node_modules', '@echogarden', 'espeak-ng-emscripten');
try {
  mkdirSync(espeakDir, { recursive: true });
  let n = 0;
  for (const f of ['espeak-ng.js', 'espeak-ng.data']) {
    if (existsSync(join(espeakPkg, f))) {
      copyFileSync(join(espeakPkg, f), join(espeakDir, f));
      n++;
    }
  }
  console.log(`postbuild-ai: ${n} espeak file(s) -> .next/server/espeak/ (bilingual G2P runtime)`);
} catch (e) {
  console.warn('postbuild-ai: espeak copy failed —', e?.message ?? e);
}
