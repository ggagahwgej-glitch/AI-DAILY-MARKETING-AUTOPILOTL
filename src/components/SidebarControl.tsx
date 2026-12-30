'use client';

/**
 * The ☰ menu button — restored (owner request). Sticky top bar so the menu is
 * always one tap away on phones; hidden on large screens where the sidebar is
 * permanently docked.
 */
export default function SidebarControl({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <div className="sticky top-0 z-20 mb-4 flex items-center gap-3 border-b border-white/[0.06] bg-ink-950/80 px-1 py-2 backdrop-blur lg:hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-label={open ? 'Close menu' : 'Open menu'}
        aria-expanded={open}
        className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-lg text-gray-200 transition hover:border-white/25 hover:bg-white/[0.09]"
      >
        ☰
      </button>
      <span className="font-display text-sm font-bold text-white">Machiavelli Autopilot</span>
    </div>
  );
}
