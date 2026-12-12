/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Native modules used in route handlers must stay external to the bundle.
  serverExternalPackages: ['@napi-rs/canvas', 'ffmpeg-static', 'pdfkit'],
  // The PDF font file must be shipped with the serverless functions.
  // ffmpeg-static's binary is loaded via a dynamic path (path.join(__dirname, …))
  // so node-file-tracing misses it — video assembly would find no ffmpeg at all.
  outputFileTracingIncludes: {
    '/api/pack': ['./src/lib/fonts/**', './node_modules/pdfkit/js/data/**', './node_modules/ffmpeg-static/**'],
    '/api/cron/daily': ['./src/lib/fonts/**', './node_modules/pdfkit/js/data/**', './node_modules/ffmpeg-static/**'],
    '/api/pack/file': ['./src/lib/fonts/**', './node_modules/pdfkit/js/data/**', './node_modules/ffmpeg-static/**'],
    '/api/video': ['./src/lib/fonts/**', './node_modules/pdfkit/js/data/**', './node_modules/ffmpeg-static/**'],
    '/api/exports': ['./src/lib/fonts/**', './node_modules/pdfkit/js/data/**', './node_modules/ffmpeg-static/**'],
  },
  experimental: {
    serverActions: { bodySizeLimit: '8mb' },
  },
};

export default nextConfig;
