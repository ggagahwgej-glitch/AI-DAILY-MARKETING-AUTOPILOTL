/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Native modules used in route handlers must stay external to the bundle.
  serverExternalPackages: ['@napi-rs/canvas', 'ffmpeg-static', 'pdfkit'],
  // The PDF font file must be shipped with the serverless functions.
  outputFileTracingIncludes: {
    '/api/pack': ['./src/lib/fonts/**', './node_modules/pdfkit/js/data/**'],
    '/api/cron/daily': ['./src/lib/fonts/**', './node_modules/pdfkit/js/data/**'],
  },
  experimental: {
    serverActions: { bodySizeLimit: '8mb' },
  },
};

export default nextConfig;
