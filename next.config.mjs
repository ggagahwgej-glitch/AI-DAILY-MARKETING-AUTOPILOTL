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
  outputFileTracingIncludes: (() => {
    // Task-40: the byte-identical heavy-route list (every heavy route MUST
    // carry the SAME list — unique per-route sets split routes out of shared
    // lambda groups and blow the Hobby plan's 12-serverless-function limit).
    // eSpeak NG (bilingual G2P — native Hindi) ships its JS + 24 MB data right
    // inside the lambda so the G2P loads instantly from disk, zero fetches.
    const HEAVY = [
      './src/lib/fonts/**',
      './node_modules/pdfkit/js/data/**',
      './node_modules/ffmpeg-static/**',
      './node_modules/@ffmpeg-installer/**',
      './node_modules/@expo-google-fonts/**',
      './node_modules/@echogarden/espeak-ng-emscripten/**',
    ];
    return {
      '/api/pack': [...HEAVY],
      '/api/cron/daily': [...HEAVY],
      '/api/pack/file': [...HEAVY],
      '/api/video': [...HEAVY],
      '/api/exports': [...HEAVY],
      '/api/posters': [...HEAVY],
      '/api/captions': [...HEAVY],
      '/api/tts': [...HEAVY],
      '/api/voice': [...HEAVY],
      '/api/monitor': [...HEAVY],
    };
  })(),
  experimental: {
    serverActions: { bodySizeLimit: '8mb' },
  },
};

export default nextConfig;
