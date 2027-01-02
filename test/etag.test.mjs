// The app's files revalidate: an ETag on every static file and 304 when the browser already has it, also for the
// weak ETag Cloudflare hands out after compressing (W/"…"). Before, "no-cache" files had no ETag, so every visit
// downloaded the whole app again (platform sweep, 2 Jan 2027).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { OWNER, startPortal } from './helpers.mjs';

let p;
before(async () => { p = await startPortal({ vars: { DEV_EMAIL: OWNER, OWNER_EMAILS: OWNER } }); });
after(() => p?.close());

test('app files carry an ETag and answer 304 for it, strong or weak', async () => {
  for (const path of ['/app.css', '/app.js', '/']) {
    const first = await p.call(OWNER, 'GET', path);
    assert.equal(first.status, 200, path);
    const tag = first.headers.get('etag');
    assert.match(tag || '', /^"[0-9a-f]{16}"$/, path);
    assert.equal((await p.call(OWNER, 'GET', path, null, { 'if-none-match': tag })).status, 304, path);
    assert.equal((await p.call(OWNER, 'GET', path, null, { 'if-none-match': `W/${tag}` })).status, 304, `${path} weak`);
    assert.equal((await p.call(OWNER, 'GET', path, null, { 'if-none-match': 'W/"0000"' })).status, 200, `${path} changed`);
  }
});
