/**
 * Postbuild: copy the Kokoro voice embeddings into .next/server/voices/ — the
 * bundled kokoro-js resolves `__dirname/../voices/<name>.bin` from its server
 * chunk, i.e. exactly this directory inside the lambda.
 */
import { copyFileSync, mkdirSync, readdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'node_modules', 'kokoro-js', 'voices');
const to = join(root, '.next', 'server', 'voices');
if (!existsSync(from)) {
  console.log('postbuild-ai: no voices dir (prepare-ai-runtime should have created one)');
  process.exit(0);
}
mkdirSync(to, { recursive: true });
let n = 0;
for (const f of readdirSync(from)) {
  if (f.endsWith('.bin')) {
    copyFileSync(join(from, f), join(to, f));
    n++;
  }
}
console.log(`postbuild-ai: ${n} voice file(s) -> .next/server/voices/`);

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
