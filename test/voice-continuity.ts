import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runFfmpeg } from '../src/lib/video/ffmpeg';
import { shapeVoiceToScript } from '../src/lib/video/scriptSync';
import { geminiSpeechText } from '../src/lib/voice/pronunciation';
import { textToIndianScript } from '../src/lib/voice/hinglishG2p';
import { hasOrderedProductBlocks } from '../src/lib/video/hookScript';

async function main() {
  assert.equal(geminiSpeechText('Machiavelli se grab karo, abhi!'), 'माकियावेली se grab karo, abhi!');
  assert.equal(geminiSpeechText('MACHIAVELLI. machiavelli'), 'माकियावेली. माकियावेली');
  assert.equal(geminiSpeechText('Watch this!'), 'Watch this!');
  assert.ok(textToIndianScript('Machiavelli se grab karo').startsWith('माकियावेली'));
  const blocks = [0, 1, 1, 2, 3, 6].map((product) => ({ product, line: 'test', t: '', beat: 'proof', direction: '' }));
  assert.equal(hasOrderedProductBlocks(blocks, 3), true);
  assert.equal(hasOrderedProductBlocks([blocks[0], blocks[2], blocks[4], blocks[3], blocks[5]], 3), false);
  assert.equal(hasOrderedProductBlocks(blocks.slice(0, -2), 3), false);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'voice-continuity-'));
  try {
    const file = path.join(dir, 'take.mp3');
    const ff = await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=420:duration=6', '-c:a', 'libmp3lame', file]);
    assert.equal(ff.code, 0, ff.stderr?.slice(-500));
    const original = await fs.readFile(file);
    const lines = ['Namaste dosto', 'Ye product dekho', 'Kya baat hai', 'Machiavelli se grab karo'].map((line) => ({ line, t: '', beat: 'proof', direction: '' }));
    const result = await shapeVoiceToScript(original, lines, { preserveTake: true });
    assert.equal(result.shaped, true);
    assert.deepEqual(result.audio, original, 'Every approved take must be byte-for-byte unchanged');
    const shortTake = await shapeVoiceToScript(original, lines.slice(0, 2), { preserveTake: true });
    assert.deepEqual(shortTake.audio, original);
    assert.equal(shortTake.timing.length, 2);
    assert.equal(result.timing.length, lines.length);
    assert.ok(result.durationSec >= 5.9 && result.durationSec <= 6.2, `${result.durationSec}s`);
    assert.ok(Math.abs(result.timing.at(-1)!.end - result.durationSec) < 0.15);
    console.log('Voice continuity + phonetic brand tests passed');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
