/**
 * Prebuild: copy the ONNX Runtime WASM backends into /public/ai so the MIA
 * Local Core can fetch them from our own origin at runtime (the AI stack is
 * webpack-bundled, so node_modules files are invisible to file tracing).
 */
import { copyFileSync, mkdirSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'onnxruntime-web', 'dist');
const dst = join(root, 'public', 'ai');
mkdirSync(dst, { recursive: true });

let copied = 0;
for (const f of readdirSync(src)) {
  // The two standard CPU WASM builds; jsep (CUDA/WebGPU) is not needed.
  if (f === 'ort-wasm-simd-threaded.wasm' || f === 'ort-wasm-simd.wasm') {
    copyFileSync(join(src, f), join(dst, f));
    copied++;
  }
}
if (copied === 0) {
  console.warn('copy-ai-wasm: no wasm files found in onnxruntime-web/dist');
} else {
  console.log(`copy-ai-wasm: ${copied} file(s) -> public/ai`);
}
