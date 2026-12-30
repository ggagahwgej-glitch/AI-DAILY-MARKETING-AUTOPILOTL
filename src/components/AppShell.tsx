'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Sidebar from './Sidebar';
import SidebarControl from './SidebarControl';

/**
 * App shell with the full sidebar + ☰ menu (restored per owner request).
 * Everything that was hidden is visible again; no engine was removed.
 */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // Close the mobile drawer on navigation.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  return (
    <div className="min-h-screen lg:pl-72">
      <Sidebar open={open} onClose={() => setOpen(false)} />
      <main className="min-h-screen">
        <div className="mx-auto max-w-6xl px-4 py-4 pb-20 sm:px-6 lg:px-8 lg:py-9">
          <SidebarControl open={open} onToggle={() => setOpen((v) => !v)} />
          {children}
        </div>
      </main>
    </div>
  );
}
