'use client';

import Link from 'next/link';

/**
 * Navigation restricted strictly to Daily Pack. All other sections operate
 * invisibly in the background and are blocked server-side in middleware.
 */
export default function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  void open;
  return (
    <aside className="sr-only" aria-hidden="true">
      <Link href="/pack" onClick={onClose}>
        Daily Pack
      </Link>
    </aside>
  );
}
