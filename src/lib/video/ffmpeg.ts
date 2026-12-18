/**
 * Standalone ffmpeg runner — deliberately FREE of the canvas/motion import
 * chain in video/assemble.ts so light API routes (like /api/tts) can encode
 * audio without pulling native modules into their lambda bundle.
 * Keep in sync with the runner in video/assemble.ts.
 */

import { spawn } from 'child_process';

async function fileExists(p: string): Promise<boolean> {
  try {
    const fs = await import('fs/promises');
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function resolveFfmpeg(): Promise<string> {
  if (process.env.FFMPEG_PATH && (await fileExists(process.env.FFMPEG_PATH))) {
    return process.env.FFMPEG_PATH;
  }
  try {
    const mod = await import('@ffmpeg-installer/ffmpeg');
    const p = (mod.default ?? mod) as { path?: string };
    if (p.path && (await fileExists(p.path))) return p.path;
  } catch {
    /* not installed */
  }
  try {
    const ffmpegStatic = (await import('ffmpeg-static')).default;
    if (ffmpegStatic && (await fileExists(ffmpegStatic))) return ffmpegStatic;
  } catch {
    /* not installed */
  }
  return 'ffmpeg'; // hope it is on PATH (production containers)
}

export function runFfmpeg(args: string[], timeoutMs = 150000): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    void resolveFfmpeg().then((bin) => {
      const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        reject(new Error(`ffmpeg timed out after ${timeoutMs / 1000}s`));
      }, timeoutMs);
      proc.stderr.on('data', (d: Buffer) => {
        stderr += d.toString();
        if (stderr.length > 60000) stderr = stderr.slice(-30000);
      });
      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? -1, stderr });
      });
    });
  });
}
