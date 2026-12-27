import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Daily Pack',
  description: 'Daily content pack.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#07090f',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">
        <div className="min-h-screen">
          <main className="min-h-screen">
            <div className="mx-auto max-w-5xl px-4 py-6 pb-20 sm:px-6 lg:px-8 lg:py-9">
              {children}
            </div>
          </main>
        </div>
      </body>
    </html>
  );
}
