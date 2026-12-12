import path from 'path';
import fs from 'fs/promises';
import { NextRequest } from 'next/server';
import { resolveFfmpeg, runFfmpeg } from '@/lib/video/assemble';
import { DATA_DIR } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * GET /api/pack/test-video — live engine diagnostic.
 * Resolves ffmpeg, prints its version, renders a tiny 2-scene video through
 * the REAL pipeline and reports timing + bytes as JSON. Proves (or explains)
 * video assembly on the deployed lambda in under a minute.
 */
export async function GET(_req: NextRequest) {
  const out: Record<string, unknown> = { ok: false };
  try {
    const t0 = Date.now();
    const bin = await resolveFfmpeg();
    out.ffmpegPath = bin;
    out.resolveMs = Date.now() - t0;

    // Does the binary exist and run?
    let exists = false;
    if (bin !== 'ffmpeg') {
      try {
        await fs.access(bin);
        exists = true;
      } catch {
        exists = false;
      }
    }
    out.binaryExists = exists;

    const ver = await runFfmpeg(['-version'], 15000);
    out.versionCode = ver.code;
    out.versionLine = ver.stderr.split('\n')[0] ?? ver.stderr.slice(0, 120);

    // Micro render: 2 x 2s scenes at 1080x1920 through the same encode path.
    const workDir = path.join(DATA_DIR, 'videos', 'test-video');
    await fs.mkdir(workDir, { recursive: true });
    const s1 = path.join(workDir, 's1.mp4');
    const s2 = path.join(workDir, 's2.mp4');
    const fin = path.join(workDir, 'final.mp4');

    const t1 = Date.now();
    const r1 = await runFfmpeg(
      ['-y', '-f', 'lavfi', '-t', '2', '-i', 'color=c=0x12142b:s=1080x1920:rate=25', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-an', s1],
      60000,
    );
    out.scene1Code = r1.code;
    if (r1.code !== 0) out.scene1Err = r1.stderr.slice(-300);

    const r2 = await runFfmpeg(
      ['-y', '-f', 'lavfi', '-t', '2', '-i', 'color=c=0x1a2340:s=1080x1920:rate=25', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-an', s2],
      60000,
    );
    out.scene2Code = r2.code;
    if (r2.code !== 0) out.scene2Err = r2.stderr.slice(-300);

    const listFile = path.join(workDir, 'list.txt');
    await fs.writeFile(listFile, `file '${s1}'\nfile '${s2}'\n`);
    const rc = await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', fin], 60000);
    out.concatCode = rc.code;
    if (rc.code !== 0) out.concatErr = rc.stderr.slice(-300);
    out.renderMs = Date.now() - t1;

    try {
      const st = await fs.stat(fin);
      out.finalBytes = st.size;
    } catch {
      out.finalBytes = 0;
    }
    out.ok = r1.code === 0 && r2.code === 0 && rc.code === 0 && (out.finalBytes as number) > 0;
  } catch (err) {
    out.error = err instanceof Error ? err.message : String(err);
  }
  return Response.json(out);
}
