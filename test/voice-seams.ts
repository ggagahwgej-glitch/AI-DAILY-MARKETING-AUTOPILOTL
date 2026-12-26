import assert from 'node:assert/strict';
import { joinPcmSentences } from '../src/lib/voice/pcmJoin';

function sentence(hz: number): Buffer {
  const rate = 24000;
  const out = Buffer.alloc(rate * 2); // 0.25s silence, 0.5s speech, 0.25s silence
  for (let i = rate / 4; i < rate * 0.75; i++) {
    out.writeInt16LE(Math.round(6000 * Math.sin(i * 2 * Math.PI * hz / rate)), i * 2);
  }
  return out;
}
const a = sentence(420);
const b = sentence(520);
assert.equal(joinPcmSentences([a]).length, a.length, 'a short take must remain untouched');
const joined = joinPcmSentences([a, b]);
assert.ok(joined.length < a.length + b.length - 0.35 * 24000 * 2, 'model seam silence should be removed');
assert.ok(joined.length > 24000 * 2 * 0.8, 'speech must not be truncated');
assert.throws(() => joinPcmSentences([a, Buffer.alloc(b.length)]), /no audible audio/);
console.log('Long-script sentence seams trimmed and crossfaded');
