'use client';

import { useState } from 'react';
import Sidebar from './Sidebar';

export default function SidebarControl() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="fixed left-4 top-4 z-50 flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-ink-850/90 text-white shadow-card backdrop-blur lg:hidden"
        aria-label="Toggle navigation"
      >
        ☰
      </button>
      <Sidebar open={open} onClose={() => setOpen(false)} />
    </>
  );
}
