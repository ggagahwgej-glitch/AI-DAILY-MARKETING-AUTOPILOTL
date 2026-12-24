/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Native modules used in route handlers must stay external to the bundle.
  serverExternalPackages: [
    '@napi-rs/canvas',
    'ffmpeg-static',
    'pdfkit',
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
  //  - the embedded PDF font + pdfkit's AFM data
  // NOTE: every heavy route MUST keep the byte-identical include list — unique
  // per-route file sets split routes out of shared lambda groups and blow the
  // Hobby plan's 12-serverless-function limit. The MIA AI stack is bundled by
  // webpack (no tracing) and its wasm lives in /public/ai, so it adds NO
  // function groups here.
  outputFileTracingIncludes: {
    '/api/pack': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/cron/daily': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/pack/file': [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
    ],
    '/api/video': [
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
