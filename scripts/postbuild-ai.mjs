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
