import type { Metadata, Viewport } from 'next';
import './globals.css';
import SidebarControl from '@/components/SidebarControl';
import EphemeralBanner from '@/components/EphemeralBanner';

export const metadata: Metadata = {
  title: 'AI Daily Marketing Autopilot',
  description:
    'AI-powered daily marketing automation for product listing websites: scan your catalogue, select a product a day, generate posters, captions, videos and voiceovers that bring buyers to your website.',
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
        <div className="flex min-h-screen">
          <SidebarControl />
          <main className="min-h-screen flex-1 lg:pl-72">
            <div className="mx-auto max-w-7xl px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:py-9">
              <EphemeralBanner />
              {children}
            </div>
          </main>
        </div>
      </body>
    </html>
  );
}
