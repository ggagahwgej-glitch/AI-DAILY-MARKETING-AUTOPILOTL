import assert from 'node:assert/strict';
import { publishDailyPackToYoutube } from '../src/lib/publisher/youtube';

async function main() {
  for (const opts of [{}, { force: true }]) {
    const result = await publishDailyPackToYoutube(opts);
    assert.deepEqual(result.results, []);
    assert.match(result.skipped ?? '', /Owner review required/);
  }
  console.log('Owner review hold prevents automatic and forced YouTube uploads');
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
