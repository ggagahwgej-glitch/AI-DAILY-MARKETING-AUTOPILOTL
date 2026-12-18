import { readDB, updateDB, log } from '@/lib/store';
import { fail, ok } from '@/lib/api';
import type { AppSettings } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET() {
  const db = await readDB();
  return ok({ settings: db.settings });
}

export async function PUT(req: Request) {
  try {
    const body = (await req.json()) as Partial<AppSettings>;
    await updateDB((db) => {
      if (body.noRepeatDays !== undefined) {
        const n = Math.floor(Number(body.noRepeatDays));
        if (n < 1 || n > 365) throw new Error('no-repeat period must be 1–365 days');
        db.settings.noRepeatDays = n;
      }
      if (body.automation) Object.assign(db.settings.automation, body.automation);
      if (body.video) Object.assign(db.settings.video, body.video);
      if (body.voice) Object.assign(db.settings.voice, body.voice);
      if (body.defaultPosterStyle) db.settings.defaultPosterStyle = body.defaultPosterStyle;
      if (body.platforms) db.settings.platforms = body.platforms;
      if (body.captionTone) db.settings.captionTone = body.captionTone;
      if (body.strictFreeMode !== undefined) db.settings.strictFreeMode = Boolean(body.strictFreeMode);
      if (body.watermarkPolicy !== undefined) db.settings.watermarkPolicy = body.watermarkPolicy;
      if (body.brain) Object.assign(db.settings.brain, body.brain);
      if (body.instagram) db.settings.instagram = { ...(db.settings.instagram ?? { enabled: true, placements: { reel: true, story: true, post: true }, audioName: '' }), ...body.instagram };
      if (body.youtube) db.settings.youtube = { enabled: body.youtube.enabled === true };
      return undefined;
    });
    await log('settings', 'Settings updated', 'success');
    return ok({ message: 'Settings saved.' });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}
