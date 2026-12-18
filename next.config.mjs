/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Native modules used in route handlers must stay external to the bundle.
  serverExternalPackages: [
    '@napi-rs/canvas',
    'ffmpeg-static',
    'pdfkit',
    '@ffmpeg-installer/ffmpeg',
    // MIA Local Core — the in-app TTS engine (Kokoro ONNX + espeak phonemizer).
    // onnxruntime-node stays external for build safety but is intentionally
    // NOT traced into lambdas — the runtime falls back to the WASM backend.
    'kokoro-js',
    '@huggingface/transformers',
    'onnxruntime-node',
    'onnxruntime-web',
    'phonemizer',
  ],
  // Assets reached through dynamic fs paths are invisible to file tracing.
  // IMPORTANT: every heavy route MUST share the byte-identical include list —
  // unique per-route file sets split routes out of their shared lambda groups
  // and blow the Hobby plan's 12-function limit.
  outputFileTracingIncludes: {
    '/api/pack': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
      // MIA Local Core runtime (WASM backend — no native ORT).
      './node_modules/onnxruntime-web/dist/**',
      './node_modules/@huggingface/transformers/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
    ],
    '/api/cron/daily': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
      './node_modules/onnxruntime-web/dist/**',
      './node_modules/@huggingface/transformers/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
    ],
    '/api/pack/file': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
      './node_modules/onnxruntime-web/dist/**',
      './node_modules/@huggingface/transformers/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
    ],
    '/api/video': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
      './node_modules/onnxruntime-web/dist/**',
      './node_modules/@huggingface/transformers/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
    ],
    '/api/exports': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
      './node_modules/onnxruntime-web/dist/**',
      './node_modules/@huggingface/transformers/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
    ],
    '/api/tts': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
      './node_modules/onnxruntime-web/dist/**',
      './node_modules/@huggingface/transformers/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
    ],
    '/api/posters': ['./src/lib/fonts/**', './node_modules/@expo-google-fonts/**'],
    '/api/captions': ['./src/lib/fonts/**', './node_modules/@expo-google-fonts/**'],
  },
  experimental: {
    serverActions: { bodySizeLimit: '8mb' },
  },
};

export default nextConfig;
