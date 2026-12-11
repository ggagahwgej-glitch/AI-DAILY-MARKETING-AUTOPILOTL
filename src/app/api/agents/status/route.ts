import { cmiaStatus } from '@/lib/agents/cmia';
import { ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  return ok(await cmiaStatus());
}
