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
    'kokoro-js',
    '@huggingface/transformers',
    'onnxruntime-node',
    'onnxruntime-web',
    'phonemizer',
  ],
  // Assets reached through dynamic fs paths are invisible to file tracing:
  //  - the full-featured ffmpeg binary (@ffmpeg-installer — drawtext/eq/…)
  //  - canvas fonts (Poppins/Inter via @expo-google-fonts)
  //  - the embedded PDF font + pdfkit's AFM data
  outputFileTracingIncludes: {
    '/api/tts': [
      './node_modules/onnxruntime-node/**',
      './node_modules/onnxruntime-web/**',
      './node_modules/@huggingface/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
    ],
    '/api/pack': [
      './node_modules/onnxruntime-node/**',
      './node_modules/onnxruntime-web/**',
      './node_modules/@huggingface/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/cron/daily': [
      './node_modules/onnxruntime-node/**',
      './node_modules/onnxruntime-web/**',
      './node_modules/@huggingface/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/pack/file': [
      './node_modules/onnxruntime-node/**',
      './node_modules/onnxruntime-web/**',
      './node_modules/@huggingface/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/video': [
      './node_modules/onnxruntime-node/**',
      './node_modules/onnxruntime-web/**',
      './node_modules/@huggingface/**',
      './node_modules/kokoro-js/**',
      './node_modules/phonemizer/**',
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/exports': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/posters': ['./src/lib/fonts/**', './node_modules/@expo-google-fonts/**'],
    '/api/captions': ['./src/lib/fonts/**', './node_modules/@expo-google-fonts/**'],
  },
  experimental: {
    serverActions: { bodySizeLimit: '8mb' },
  },
};

export default nextConfig;
