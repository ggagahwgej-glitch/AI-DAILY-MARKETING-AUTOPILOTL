/** Assets needed by every route that can invoke FFmpeg or render text. */
const heavyRouteAssets = [
  './src/lib/fonts/**',
  './node_modules/ffmpeg-static/**',
  './node_modules/@ffmpeg-installer/**',
  './node_modules/@expo-google-fonts/**',
];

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
  // Every FFmpeg-capable route uses the exact same include list. Unique
  // per-route file sets split routes out of shared lambda groups and can blow
  // the Hobby plan's function limit. In particular, /api/video and /api/tts
  // are active routes and must not be omitted like the old dead routes.
  outputFileTracingIncludes: {
    '/api/pack': heavyRouteAssets,
    '/api/cron/daily': heavyRouteAssets,
    '/api/pack/file': heavyRouteAssets,
    '/api/video': heavyRouteAssets,
    '/api/tts': heavyRouteAssets,
  },
  experimental: {
    serverActions: { bodySizeLimit: '8mb' },
  },
};

export default nextConfig;
