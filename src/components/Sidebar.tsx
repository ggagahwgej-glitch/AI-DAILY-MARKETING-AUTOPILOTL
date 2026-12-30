'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/**
 * Full navigation — every module of the platform is reachable again
 * (owner request: "jo jo gayab kiya tha unko on kar do"). Nothing was
 * deleted; the automation engines that run in the background are unchanged.
 */
const NAV: { href: string; label: string; hint: string; icon: string }[] = [
  { href: '/pack', label: 'Daily Pack', hint: 'Video + voice + upload', icon: '🎬' },
  { href: '/daily', label: 'Daily Automation', hint: 'One-click full run', icon: '⚡' },
  { href: '/scanner', label: 'Product Scanner', hint: 'Machiavelli feed', icon: '🔍' },
  { href: '/video', label: 'Video Studio', hint: 'Render & blueprints', icon: '🎞️' },
  { href: '/voice', label: 'Voice Studio', hint: 'Hindi voice engine', icon: '🎙️' },
  { href: '/publishing', label: 'Publishing', hint: 'YouTube & Instagram', icon: '🚀' },
  { href: '/website', label: 'Website', hint: 'Connected store', icon: '🌐' },
  { href: '/analytics', label: 'Analytics', hint: 'Traffic & growth', icon: '📈' },
  { href: '/providers', label: 'AI Providers', hint: 'Free model stack', icon: '🧠' },
  { href: '/settings', label: 'Settings', hint: 'Keys, voice, publish', icon: '⚙️' },
];

export default function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname() || '/';

  return (
    <>
      {/* Mobile backdrop */}
      <div
        onClick={onClose}
        aria-hidden="true"
        className={`fixed inset-0 z-30 bg-black/60 backdrop-blur-sm transition-opacity lg:hidden ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-white/[0.07] bg-ink-900/95 backdrop-blur transition-transform duration-300 lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <Link href="/pack" onClick={onClose} className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent/20 text-lg">🛍️</span>
            <span>
              <span className="block font-display text-sm font-bold text-white">Machiavelli</span>
              <span className="block text-[11px] font-medium uppercase tracking-wider text-gray-500">
                Marketing Autopilot
              </span>
            </span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 text-gray-400 hover:border-white/25 hover:text-white lg:hidden"
          >
            ✕
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <ul className="space-y-1">
            {NAV.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onClose}
                    className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors ${
                      active
                        ? 'bg-accent/15 text-white shadow-[inset_0_0_0_1px_rgba(109,92,255,0.35)]'
                        : 'text-gray-300 hover:bg-white/[0.05] hover:text-white'
                    }`}
                  >
                    <span className="text-base leading-none">{item.icon}</span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{item.label}</span>
                      <span className="block truncate text-[11px] text-gray-500">{item.hint}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-t border-white/[0.07] px-4 py-3 text-[11px] text-gray-500">
          All modules ON · auto-publish enabled
        </div>
      </aside>
    </>
  );
}
