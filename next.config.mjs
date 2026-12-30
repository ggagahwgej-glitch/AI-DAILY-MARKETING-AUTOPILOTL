/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Native modules used in route handlers must stay external to the bundle.
  serverExternalPackages: [
    '@napi-rs/canvas',
    'ffmpeg-static',
    '@ffmpeg-installer/ffmpeg',
    // MIA Local Core: the ORT native backend is external for build safety but
    // intentionally never traced into lambdas — the runtime uses the WASM
    // backend instead (wasm files are copied to /public/ai by the prebuild
    // script and fetched from our own origin).
    'onnxruntime-node',
  ],
  // Assets reached through dynamic fs paths are invisible to file tracing:
  //  - the full-featured ffmpeg binary (@ffmpeg-installer — drawtext/eq/…)
  //  - canvas fonts (Poppins/Inter via @expo-google-fonts)
  // NOTE: every active heavy route keeps the byte-identical include list —
  // unique per-route file sets split routes out of shared lambda groups and
  // blow the Hobby plan's 12-serverless-function limit. Dead routes
  // (/api/posters, /api/exports, /api/captions, /api/video) and unused pdfkit
  // were removed to shrink every deployment bundle.
  outputFileTracingIncludes: {
    '/api/pack': [
      './src/lib/fonts/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/cron/daily': [
      './src/lib/fonts/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/pack/file': [
      './src/lib/fonts/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    // Voice Studio backend (restored) — mp3 mastering + ffmpeg diagnostics run
    // inside this lambda, so the ffmpeg binaries must be traced with it.
    '/api/voice': [
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
    ],
    '/api/tts': [
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
    ],
  },
  experimental: {
    serverActions: { bodySizeLimit: '8mb' },
  },
};

export default nextConfig;
