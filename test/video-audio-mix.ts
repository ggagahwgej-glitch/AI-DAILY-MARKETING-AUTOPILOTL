import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runFfmpeg } from '../src/lib/video/ffmpeg';
import { voiceSfxFilterGraph } from '../src/lib/video/audioMix';

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audio-mux-'));
  try {
    const out = path.join(dir, 'mix.wav');
    // Speech stops after 1 second; SFX must continue through the 2s endcard.
    const result = await runFfmpeg([
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=420:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=2',
      '-filter_complex', voiceSfxFilterGraph(), '-map', '[aout]',
      '-t', '2', '-ar', '44100', '-ac', '2', out,
    ]);
    assert.equal(result.code, 0, result.stderr.slice(-1000));
    const tail = await runFfmpeg(['-ss', '1.3', '-i', out, '-t', '0.4', '-af', 'volumedetect', '-f', 'null', '-']);
    assert.equal(tail.code, 0, tail.stderr.slice(-700));
    const mean = /mean_volume: ([-\d.]+) dB/.exec(tail.stderr)?.[1];
    assert.ok(mean && Number(mean) > -65, `endcard SFX missing: ${mean}`);
    console.log('Audio mix retains endcard SFX after the voice ends');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
