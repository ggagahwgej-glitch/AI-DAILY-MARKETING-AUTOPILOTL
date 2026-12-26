import assert from 'node:assert/strict';
import { locateSpokenHandoffs, sectionTimeline, type TaggedLine } from '../src/lib/video/sectionSync';

const lines: TaggedLine[] = [
  ...[0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 6].map((product, i) => ({
    product, line: `Spoken beat ${i} for product ${product}`, beat: 'proof', direction: '', t: '',
  })),
];
const voice = Buffer.from('approved voice bytes stay unchanged');
const original = Buffer.from(voice);
const mockFetch = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const body = JSON.parse(String(init?.body)) as { contents: { parts: { inlineData?: { data: string } }[] }[] };
  assert.deepEqual(Buffer.from(body.contents[0].parts[1].inlineData!.data, 'base64'), voice);
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"times":[4.2,13.5,21.8,29.4]}' }] } }] }), { status: 200 });
};

async function main() {
  const cuts = await locateSpokenHandoffs(voice, ['Face Wash', 'Shirt', 'Tee'], 34, ['test-key'], mockFetch as typeof fetch);
  assert.deepEqual(cuts, [4.2, 13.5, 21.8, 29.4]);
  const timeline = sectionTimeline(lines, 3, 34, cuts);
  assert.equal(timeline.length, 15, 'every script line receives a real section window');
  assert.equal(timeline[2].start, 4.2, 'intro ends exactly when product 1 starts speaking');
  assert.equal(timeline[6].start, 13.5, 'product 2 must wait until narrator begins it');
  assert.equal(timeline[10].start, 21.8, 'product 3 must wait until narrator begins it');
  assert.equal(timeline[14].start, 29.4, 'CTA/outro must wait until product 3 narration finishes');
  assert.equal(timeline[14].end, 34);
  assert.deepEqual(voice, original, 'approved voice must not be changed');
  assert.throws(() => sectionTimeline(lines, 3, 34, [4.2, 21.8, 13.5, 29.4]), /ordered/);
  assert.throws(() => sectionTimeline(lines.slice(2), 3, 34, cuts), /ordered intro/);
  console.log('Spoken product handoffs drive scene boundaries; voice preserved');
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
