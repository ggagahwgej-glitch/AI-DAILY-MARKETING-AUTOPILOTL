import { brainStatus } from '@/lib/brain';
import { BRAIN_MODELS } from '@/lib/brain/registry';
import { readDB, updateDB, log } from '@/lib/store';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  return ok(await brainStatus());
}

export async function PATCH(req: Request) {
  try {
    const body = (await req.json()) as {
      modelOrder?: string[];
      autoSwitch?: boolean;
      enabled?: boolean;
      maxRetriesPerStep?: number;
      strictFreeMode?: boolean;
    };
    await updateDB((db) => {
      if (body.modelOrder) {
        const valid = body.modelOrder.filter((id) => BRAIN_MODELS.some((m) => m.id === id));
        if (valid.length > 0) db.settings.brain.modelOrder = valid;
      }
      if (body.autoSwitch !== undefined) db.settings.brain.autoSwitch = Boolean(body.autoSwitch);
      if (body.enabled !== undefined) db.settings.brain.enabled = Boolean(body.enabled);
      if (body.maxRetriesPerStep !== undefined) {
        const n = Math.floor(Number(body.maxRetriesPerStep));
        if (n < 0 || n > 5) throw new Error('maxRetriesPerStep must be 0–5');
        db.settings.brain.maxRetriesPerStep = n;
      }
      if (body.strictFreeMode !== undefined) {
        db.settings.strictFreeMode = Boolean(body.strictFreeMode);
      }
      return undefined;
    });
    await log('brain', 'Brain settings updated', 'success');
    return ok({ message: 'Brain settings saved.', settings: (await readDB()).settings.brain, strictFreeMode: (await readDB()).settings.strictFreeMode });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}
