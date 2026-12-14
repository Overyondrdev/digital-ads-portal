// The tour (handbook 13 "Tours"), through the real Worker: GET/POST /api/tour by login, the version only goes up,
// done sets completed_at, CSRF on POST, bad input refused; the kit's tour files are served. Fictional people only.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { EDITOR, OWNER, VIEWER, startPortal } from './helpers.mjs';

let p;
before(async () => { p = await startPortal({ vars: { DEV_EMAIL: OWNER, OWNER_EMAILS: OWNER } }); });
after(() => p?.close());

test('tour progress: never seen, then seen; per person; only goes up; done sets completed_at', async () => {
  assert.deepEqual((await p.call(VIEWER, 'GET', '/api/tour?tour=ads')).body, { tour: 'ads', seen_version: null, completed_at: null });
  assert.equal((await p.call(VIEWER, 'POST', '/api/tour', { tour: 'ads', seen_version: 2 })).status, 200);
  assert.equal((await p.call(VIEWER, 'POST', '/api/tour', { tour: 'ads', seen_version: 1, done: true })).status, 200);
  const r = (await p.call(VIEWER, 'GET', '/api/tour?tour=ads')).body;
  assert.equal(r.seen_version, 2);
  assert.ok(r.completed_at);
  assert.equal((await p.call(EDITOR, 'GET', '/api/tour?tour=ads')).body.seen_version, null);
});

test('tour progress: CSRF on POST; bad input refused', async () => {
  assert.equal((await p.call(VIEWER, 'POST', '/api/tour', { tour: 'ads', seen_version: 1 }, { 'x-yondr-ads': null })).status, 403);
  for (const b of [{ tour: 'Ads!', seen_version: 1 }, { tour: 'ads', seen_version: -1 }, { tour: 'ads', seen_version: '1' }])
    assert.equal((await p.call(VIEWER, 'POST', '/api/tour', b)).status, 400, JSON.stringify(b));
});

test('the kit tour files are served; the old tour.js is gone', async () => {
  for (const f of ['/yondr-tour.js', '/yondr-tour.css']) assert.equal((await p.call(VIEWER, 'GET', f)).status, 200, f);
  assert.equal((await p.call(VIEWER, 'GET', '/tour.js')).status === 200, false);
});
