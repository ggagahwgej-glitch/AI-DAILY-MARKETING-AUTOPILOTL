import { detectWebsiteName } from '@/lib/scanner';
import { fail, ok } from '@/lib/api';
import { updateDB, log } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const { url } = (await req.json()) as { url: string };
  if (!url) return fail('URL required');
  try {
    const name = await detectWebsiteName(url);
    if (!name) return fail('Could not detect a website name from that URL (network may be restricted). You can type the name manually.');
    await updateDB((db) => {
      if (db.website.autoDetectName) db.website.name = name;
      return undefined;
    });
    await log('website', `Website name detected: ${name}`, 'success');
    return ok({ name, message: `Detected website name: "${name}"` });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), 500);
  }
}
