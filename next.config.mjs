/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Native modules used in route handlers must stay external to the bundle.
  serverExternalPackages: ['@napi-rs/canvas', 'ffmpeg-static', 'pdfkit', '@ffmpeg-installer/ffmpeg'],
  // Assets reached through dynamic fs paths are invisible to file tracing:
  //  - the full-featured ffmpeg binary (@ffmpeg-installer — drawtext/eq/…)
  //  - canvas fonts (Poppins/Inter via @expo-google-fonts)
  //  - the embedded PDF font + pdfkit's AFM data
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
