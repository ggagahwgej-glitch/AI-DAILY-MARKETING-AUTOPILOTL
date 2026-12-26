/** Join separately synthesized 24kHz mono s16le sentences without the
 * model's long leading/trailing silence or an artificial inserted gap. Only
 * trims >150ms silence at seams; retains 30ms breath and crossfades 20ms. */
export function joinPcmSentences(chunks: Buffer[], rate = 24000): Buffer {
  if (!chunks.length) throw new Error('No voice audio');
  if (chunks.length === 1) return chunks[0];
  const samples = (b: Buffer) => Math.floor(b.length / 2);
  const keep = Math.round(rate * 0.03);
  const minSilence = Math.round(rate * 0.15);
  const threshold = 120; // 0.4% full-scale: protect quiet consonants
  const trimmed = chunks.map((b) => {
    const n = samples(b);
    let first = 0;
    while (first < n && Math.abs(b.readInt16LE(first * 2)) < threshold) first++;
    let last = n - 1;
    while (last > first && Math.abs(b.readInt16LE(last * 2)) < threshold) last--;
    if (first === n) throw new Error('Voice sentence contains no audible audio');
    const from = first > minSilence ? Math.max(0, first - keep) : 0;
    const to = n - last - 1 > minSilence ? Math.min(n, last + keep + 1) : n;
    return b.subarray(from * 2, to * 2);
  });
  let out = trimmed[0];
  for (let i = 1; i < trimmed.length; i++) {
    const next = trimmed[i];
    const cross = Math.min(Math.round(rate * 0.02), Math.floor(samples(out) / 4), Math.floor(samples(next) / 4));
    if (!cross) { out = Buffer.concat([out, next]); continue; }
    const joined = Buffer.alloc(out.length + next.length - cross * 2);
    out.copy(joined, 0, 0, out.length - cross * 2);
    for (let j = 0; j < cross; j++) {
      const left = out.readInt16LE(out.length - cross * 2 + j * 2);
      const right = next.readInt16LE(j * 2);
      const weight = (j + 1) / (cross + 1);
      joined.writeInt16LE(Math.round(left * (1 - weight) + right * weight), out.length - cross * 2 + j * 2);
    }
    next.copy(joined, out.length, cross * 2);
    out = joined;
  }
  return out;
}
