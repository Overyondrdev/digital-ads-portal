// GET /api/ops/health: Yondr Ops' token-only deep health check (README "Sign-in"), through the real Worker.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { OWNER, arrange, startPortal } from './helpers.mjs';

const TOKEN = 'test-ops-health-token-0123456789abcdef';
let p;
before(async () => {
  p = await startPortal({ vars: { DEV_EMAIL: OWNER, OWNER_EMAILS: OWNER, OPS_HEALTH_TOKEN: TOKEN } });
  arrange(p.sql);
});
after(() => p?.close());

describe('GET /api/ops/health', () => {
  test('the right token: 200 with { ok, db_ms } and nothing else', async () => {
    const r = await p.call(null, 'GET', '/api/ops/health', null, { 'x-ops-token': TOKEN });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), ['db_ms', 'ok']);
    assert.equal(r.body.ok, true);
    assert.equal(typeof r.body.db_ms, 'number');
    assert.doesNotMatch(JSON.stringify(r.body), /@|camp/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });
  test('a wrong or missing token: 401 JSON, even for someone signed in', async () => {
    for (const headers of [{ 'x-ops-token': 'wrong' }, { 'x-ops-token': TOKEN + 'x' }, {}]) {
      for (const as of [null, OWNER]) {
        const r = await p.call(as, 'GET', '/api/ops/health', null, headers);
        assert.equal(r.status, 401);
        assert.match(r.headers.get('content-type'), /application\/json/);
        assert.deepEqual(Object.keys(r.body), ['error']);
      }
    }
  });
  test('only GET', async () => {
    assert.equal((await p.call(null, 'POST', '/api/ops/health', null, { 'x-ops-token': TOKEN })).status, 401);
  });
});

describe('signed out (no DEV_EMAIL)', () => {
  test('the right token answers; everything else still needs the sign-in', async () => {
    const q = await startPortal({ vars: { OPS_HEALTH_TOKEN: TOKEN } });
    try {
      const ok = await q.call(null, 'GET', '/api/ops/health', null, { 'x-ops-token': TOKEN });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.ok, true);
      assert.equal((await q.call(null, 'GET', '/api/ops/health')).status, 401);
      assert.equal((await q.call(null, 'GET', '/api/sets', null, { 'x-ops-token': TOKEN })).status, 401);
      assert.equal((await q.call(null, 'GET', '/', null, { 'x-ops-token': TOKEN })).status, 302);
    } finally { await q.close(); }
  });
});

describe('without the OPS_HEALTH_TOKEN secret', () => {
  test('always 401', async () => {
    const q = await startPortal({ vars: { DEV_EMAIL: OWNER } });
    try {
      assert.equal((await q.call(OWNER, 'GET', '/api/ops/health', null, { 'x-ops-token': '' })).status, 401);
      assert.equal((await q.call(null, 'GET', '/api/ops/health', null, { 'x-ops-token': 'anything' })).status, 401);
    } finally { await q.close(); }
  });
});
