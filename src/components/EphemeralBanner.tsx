'use client';

import { useEffect, useState } from 'react';

// Honest storage notice: on read-only filesystems (serverless) the app runs
// with a temporary store. Users must know data is not durable there.
export default function EphemeralBanner() {
  const [ephemeral, setEphemeral] = useState(false);
  useEffect(() => {
    fetch('/api/state', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setEphemeral(Boolean(d?.state?.ephemeralMode)))
      .catch(() => undefined);
  }, []);
  if (!ephemeral) return null;
  return (
    <div className="mb-5 rounded-xl border border-amberx/35 bg-amberx/10 px-4 py-3 text-sm text-amberx">
      ⚠ <span className="font-semibold">Ephemeral storage mode.</span> This deployment has no writable persistent
      disk (e.g. Vercel serverless) — catalogue, promotions and generated files reset on cold starts. Posters,
      captions and scanning work fully here; for durable history run the app on a Node server with a writable
      <code className="mx-1 rounded bg-black/30 px-1">data/</code> directory (or connect a database adapter).
    </div>
  );
}
