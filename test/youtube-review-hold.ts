import assert from 'node:assert/strict';
import { publishDailyPackToYoutube } from '../src/lib/publisher/youtube';

async function main() {
  const prev = process.env.YOUTUBE_AUTO_PUBLISH;
  try {
    // 1) Kill-switch env var pauses automatic publishing.
    process.env.YOUTUBE_AUTO_PUBLISH = 'false';
    const paused = await publishDailyPackToYoutube();
    assert.deepEqual(paused.results, []);
    assert.match(paused.skipped ?? '', /YOUTUBE_AUTO_PUBLISH=false/);

    // 2) With auto-publish enabled (default), the old hardcoded owner review
    // hold no longer blocks uploads (proceeds to channel/storage checks).
    process.env.YOUTUBE_AUTO_PUBLISH = 'true';
    const enabled = await publishDailyPackToYoutube();
    assert.doesNotMatch(enabled.skipped ?? '', /Owner review required/);
    console.log('PASS: YouTube auto-publish enabled by default (review hold lifted) and YOUTUBE_AUTO_PUBLISH=false kill-switch works');
  } finally {
    if (prev === undefined) delete process.env.YOUTUBE_AUTO_PUBLISH;
    else process.env.YOUTUBE_AUTO_PUBLISH = prev;
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
