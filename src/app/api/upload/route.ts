import fs from 'fs/promises';
import path from 'path';
import { readDB, updateDB, AUDIO_DIR, VIDEO_DIR, log, hashId, persistDataFile } from '@/lib/store';
import { ensurePromotion } from '@/lib/promotion';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Manual fallback uploads: voiceover recordings, background music, and videos
// generated manually on provider websites.
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  if (!form) return fail('multipart/form-data required');
  const file = form.get('file') as File | null;
  const kind = (form.get('kind') as string) ?? 'voice'; // voice | music | video
  const promotionId = form.get('promotionId') as string | null;
  const upProductId = (form.get('productId') as string | null) ?? undefined;
  const upProductName = (form.get('productName') as string | null) ?? undefined;
  if (!file) return fail('No file provided');

  // Self-heal the promotion record (ephemeral serverless storage) so the
  // content flags below actually attach. Storage failures are returned to the
  // caller instead of falsely reporting a durable upload.
  if (promotionId) await ensurePromotion({ promotionId, productId: upProductId, productName: upProductName });

  const ext = path.extname(file.name || '').toLowerCase() || (kind === 'video' ? '.mp4' : '.mp3');
  const buf = Buffer.from(await file.arrayBuffer());
  const name = `${kind}-${hashId(`${file.name}:${Date.now()}`)}${ext}`;

  if (kind === 'music') {
    const abs = path.join(AUDIO_DIR, name);
    await fs.writeFile(abs, buf);
    await updateDB((db) => {
      db.settings.video.musicFile = path.join('audio', name);
      return undefined;
    });
    // Task-42: "Sab kuchh suparastaar me save kar do" — uploads used to live
    // ONLY on the serverless instance's ephemeral disk and vanished on the
    // next cold start. Now every upload is mirrored into Supabase storage.
    await persistDataFile(path.join('audio', name), { required: true });
    await log('upload', `Background music uploaded: ${file.name}`, 'success');
    return ok({ message: 'Background music saved (Supabase).', relPath: path.join('audio', name) });
  }

  if (kind === 'video') {
    const abs = path.join(VIDEO_DIR, name);
    await fs.writeFile(abs, buf);
    if (promotionId) {
      await updateDB((db) => {
        const r = db.promotions.find((p) => p.id === promotionId);
        if (r) {
          r.content.videoGenerated = true;
          r.content.videoFile = path.join('videos', name);
          r.content.videoProvider = 'Manual upload (external provider)';
        }
        return undefined;
      });
    }
    await persistDataFile(path.join('videos', name), { required: true }); // Task-42: Supabase mirror (was ephemeral-only)
    await log('upload', `Video uploaded (manual provider result): ${file.name}`, 'success');
    return ok({ message: 'Video saved (Supabase, recorded as manual provider upload).', relPath: path.join('videos', name) });
  }

  // voice
  const abs = path.join(AUDIO_DIR, name);
  await fs.writeFile(abs, buf);
  if (promotionId) {
    await updateDB((db) => {
      const r = db.promotions.find((p) => p.id === promotionId);
      if (r) {
        r.content.voiceoverGenerated = true;
        r.content.voiceoverFile = path.join('audio', name);
        r.content.voiceProvider = 'Manual recording upload';
      }
      return undefined;
    });
  }
  await persistDataFile(path.join('audio', name), { required: true }); // Task-42: Supabase mirror (was ephemeral-only)
  await log('upload', `Voiceover uploaded: ${file.name}`, 'success');
  return ok({ message: 'Voiceover saved (Supabase, recorded as manual recording).', relPath: path.join('audio', name) });
}
