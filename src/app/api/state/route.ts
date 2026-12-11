import { clientState } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json({ ok: true, state: await clientState() });
}
