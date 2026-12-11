'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV = [
  { href: '/', label: 'Dashboard', icon: '◧', desc: 'Daily control center' },
  { href: '/pack', label: 'Daily Pack', icon: '▣', desc: 'Video · posters · PDF' },
  { href: '/website', label: 'Website Connection', icon: '◈', desc: 'URL · CTA · scan settings' },
  { href: '/scanner', label: 'Product Scanner', icon: '⌕', desc: 'Discover listed products' },
  { href: '/daily', label: 'Daily Product', icon: '✦', desc: 'Selection & memory' },
  { href: '/creative', label: 'Creative Studio', icon: '✎', desc: 'Posters & captions' },
  { href: '/video', label: 'Video Studio', icon: '▶', desc: 'Blueprint & assembly' },
  { href: '/voice', label: 'Voice Studio', icon: '♪', desc: 'Voiceovers' },
  { href: '/brain', label: 'AI Brain & Agents', icon: '◉', desc: 'CMIA · agents · resources' },
  { href: '/providers', label: 'AI Providers', icon: '⚙', desc: 'Keys & fallbacks' },
  { href: '/publishing', label: 'Publishing Checklist', icon: '✓', desc: 'Review & publish' },
  { href: '/analytics', label: 'Analytics', icon: '◔', desc: 'Traffic intelligence' },
  { href: '/settings', label: 'Settings', icon: '⚒', desc: 'Automation & rules' },
];

export default function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  return (
    <>
      {open && (
        <div className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm lg:hidden" onClick={onClose} />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-white/[0.06] bg-ink-900/95 backdrop-blur-xl transition-transform duration-300 lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center gap-3 px-5 py-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-accent to-sky2 text-xl font-bold text-white shadow-glow">
            A
          </div>
          <div>
            <div className="font-display text-[15px] font-semibold leading-tight text-white">
              AI Marketing <span className="gradient-text">Autopilot</span>
            </div>
            <div className="text-[11px] text-gray-500">Daily promotion engine</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
          {NAV.map((item) => {
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                className={`nav-link ${active ? 'nav-active' : ''}`}
                title={item.desc}
              >
                <span className={`flex h-8 w-8 items-center justify-center rounded-lg text-base ${active ? 'bg-accent/25 text-accent-glow' : 'bg-white/[0.05]'}`}>
                  {item.icon}
                </span>
                <span className="flex-1">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.06] px-5 py-4">
          <p className="text-[11px] leading-relaxed text-gray-500">
            Products come <span className="text-gray-300">only</span> from your connected website. The AI markets them —
            it never lists, edits or invents products.
          </p>
        </div>
      </aside>
    </>
  );
}
