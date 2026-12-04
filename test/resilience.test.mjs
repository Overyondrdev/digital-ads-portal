// Staying up through brief hiccups (src/resilience.js): reads are retried, writes are not, and side effects (last
// seen, the activity log, the bell) never fail a request. The second half breaks those tables in the real Worker's
// local D1 with triggers and checks the requests still succeed.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { quietly, retry } from '../src/resilience.js';
import { ADMIN, EDITOR, OWNER, VIEWER, arrange, startPortal } from './helpers.mjs';

const noWait = async () => {};
const quiet = (fn) => async () => { const w = console.warn, e = console.error; console.warn = console.error = () => {}; try { await fn(); } finally { console.warn = w; console.error = e; } };

describe('retry (reads)', () => {
  test('a passing failure is retried and the read succeeds', quiet(async () => {
    let calls = 0;
    const v = await retry(async () => { if (++calls < 3) throw new Error('D1_ERROR: internal error'); return 'ok'; }, { wait: noWait });
    assert.equal(v, 'ok');
    assert.equal(calls, 3);
  }));
  test('gives up after 3 tries and passes the error on', quiet(async () => {
    let calls = 0;
    await assert.rejects(retry(async () => { calls++; throw new Error('down'); }, { wait: noWait }), /down/);
    assert.equal(calls, 3);
  }));
  test('waits a little longer each time', quiet(async () => {
    const waits = [];
    await assert.rejects(retry(async () => { throw new Error('x'); }, { wait: async (ms) => { waits.push(ms); } }));
    assert.deepEqual(waits, [100, 400]);
  }));
  test('a success is not repeated', async () => {
    let calls = 0;
    assert.equal(await retry(async () => ++calls, { wait: noWait }), 1);
  });
});

describe('quietly (side effects)', () => {
  test('a failing side effect resolves to the fallback instead of throwing', quiet(async () => {
    assert.equal(await quietly('x', async () => { throw new Error('boom'); }), undefined);
    assert.deepEqual(await quietly('x', async () => { throw new Error('boom'); }, []), []);
  }));
  test('a working one returns its value', async () => {
    assert.equal(await quietly('x', async () => 42), 42);
  });
});

describe('side effects never fail a request (real Worker)', () => {
  let p;
  before(async () => {
    p = await startPortal({ vars: { DEV_EMAIL: OWNER, OWNER_EMAILS: OWNER } });
    arrange(p.sql);
  });
  after(() => p?.close());
  const fail = (table, op) => p.sql.exec(`CREATE TRIGGER fail_${table}_${op} BEFORE ${op} ON ${table} BEGIN SELECT RAISE(FAIL, 'simulated D1 failure'); END`);
  const heal = (table, op) => p.sql.exec(`DROP TRIGGER IF EXISTS fail_${table}_${op}`);

  test('the last-seen write fails: /api/me, the Campaigns page and a campaign still load', async () => {
    fail('users', 'INSERT'); fail('users', 'UPDATE');
    try {
      const me = await p.call(VIEWER, 'GET', '/api/me');
      assert.equal(me.status, 200);
      assert.equal(me.body.role, 'viewer');
      assert.equal((await p.call(EDITOR, 'GET', '/api/sets')).status, 200);
      assert.equal((await p.call(EDITOR, 'GET', '/api/sets/camp')).status, 200);
    } finally { heal('users', 'INSERT'); heal('users', 'UPDATE'); }
  });
  test('the activity log fails: the change is saved and answered normally', async () => {
    fail('activity', 'INSERT');
    try {
      const r = await p.call(EDITOR, 'POST', '/api/sets', { name: 'Resilient campaign' });
      assert.ok(r.status === 200 || r.status === 201, `status ${r.status}`);
      assert.ok(p.sql.prepare("SELECT 1 FROM ad_sets WHERE name = 'Resilient campaign'").get());
    } finally { heal('activity', 'INSERT'); }
  });
  test('the bell fails: a comment is still saved and answered normally', async () => {
    fail('notifications', 'INSERT');
    try {
      const r = await p.call(VIEWER, 'POST', '/api/ads/camp-ok/comments', { body: 'Survives a bell failure' });
      assert.equal(r.status, 200);
      assert.ok(p.sql.prepare("SELECT 1 FROM comments WHERE body = 'Survives a bell failure'").get());
    } finally { heal('notifications', 'INSERT'); }
  });
  test('the bell fails on a review: the status change stands', async () => {
    fail('notifications', 'INSERT');
    try {
      const r = await p.call(ADMIN, 'PATCH', '/api/ads/camp-review', { status: 'needs_changes' });
      assert.equal(r.status, 200);
      assert.equal(p.sql.prepare("SELECT status FROM ads WHERE id = 'camp-review'").get().status, 'needs_changes');
    } finally { heal('notifications', 'INSERT'); }
  });
});
