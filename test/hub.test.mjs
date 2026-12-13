// The Yondr home's hub API (src/hub.js): only through the binding-only `Hub` entrypoint, as the person; viewers only
// ever hear about approved ads. Unit tests on a SQLite stand-in for D1 (all migrations applied), plus the real Worker for
// the public 404.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { hubFetch, hubSearch, hubSummary } from '../src/hub.js';
import { EDITOR, EDITOR2, startPortal, VIEWER } from './helpers.mjs';

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return { db, prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.all())) };
}

const now = new Date().toISOString();
function seed(DB) {
  const ins = (sql, ...a) => DB.db.prepare(sql).run(...a);
  ins("INSERT INTO ad_sets (id, name, created_by, created_at, updated_at) VALUES ('q1-ent', 'Q1 Entertainment', ?, ?, ?)", EDITOR, now, now);
  ins("INSERT INTO ad_sets (id, name, created_by, created_at, updated_at, reviewer_email) VALUES ('edu', 'Education spring', ?, ?, ?, ?)", EDITOR, now, now, EDITOR2);
  let i = 0;
  const ad = (set, status, headline) => ins(`INSERT INTO ads (id, set_id, title, headline, kind, format, width, height, bytes, r2_key, content_type, status, uploaded_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'still', 'PNG', 300, 250, 1000, ?, 'image/png', ?, ?, ?, ?)`, `ad-${++i}`, set, `Ad ${i}`, headline, `sets/${set}/ad-${i}.png`, status, EDITOR, now, now);
  ad('q1-ent', 'in_review', 'Phones away, hands up');
  ad('q1-ent', 'in_review', 'Secret concert night');
  ad('q1-ent', 'approved', 'Be here now');
  ad('edu', 'in_review', 'Focus returns to class');
  ins("INSERT INTO notifications (email, kind, actor, text, created_at) VALUES (?, 'review_needed', ?, 'Two ads need review.', ?)", EDITOR, EDITOR2, now);
}

test('an editor sees the campaigns waiting for review that come to them; a viewer sees none', async () => {
  const env = { DB: fakeD1() };
  seed(env.DB);
  const e = await hubSummary(env, { email: EDITOR, role: 'editor' });
  assert.equal(e.portal, 'ads');
  assert.deepEqual(e.needs_you.map((n) => [n.id, n.kind, n.stage]), [['q1-ent', 'ads_review', 'review']]); // edu goes to its own reviewer
  assert.match(e.needs_you[0].label, /2 ads to review/);
  assert.equal(e.needs_you[0].url, 'https://ads.overyondrdev.com/c/q1-ent/ads');
  assert.equal(e.unread, 1);
  const r = await hubSummary(env, { email: EDITOR2, role: 'editor' });
  assert.deepEqual(r.needs_you.map((n) => n.id).sort(), ['edu', 'q1-ent']);
  const v = await hubSummary(env, { email: VIEWER, role: 'viewer' });
  assert.deepEqual(v.needs_you, []);
  assert.deepEqual(v.recent.map((x) => [x.id, x.label]), [['q1-ent', 'Ad Library · 1 ad approved']]);
});

test('search: viewers find only approved ads and campaigns that have some', async () => {
  const env = { DB: fakeD1() };
  seed(env.DB);
  const v = await hubSearch(env, { email: VIEWER, role: 'viewer' }, 'concert');
  assert.deepEqual(v.results, []);
  const e = await hubSearch(env, { email: EDITOR, role: 'editor' }, 'concert');
  assert.deepEqual(e.results.map((x) => x.type), ['ad']);
  assert.match(e.results[0].url, /\/c\/q1-ent\/ads#ad=ad-2$/);
  const vc = await hubSearch(env, { email: VIEWER, role: 'viewer' }, 'spring');
  assert.deepEqual(vc.results, []); // Education spring has no approved ad
  const ve = await hubSearch(env, { email: VIEWER, role: 'viewer' }, 'entertainment');
  assert.deepEqual(ve.results.map((x) => [x.type, x.subtitle]), [['campaign', 'Campaign · 1 ad']]);
  assert.deepEqual((await hubSearch(env, { email: VIEWER, role: 'viewer' }, 'x')).results, []);
});

test('the entrypoint: two GET paths only; no person is 401', async () => {
  const env = { DB: fakeD1() };
  const me = async () => ({ email: VIEWER, role: 'viewer' });
  const get = (p, init) => new Request('https://ads.overyondrdev.com' + p, init);
  assert.equal((await hubFetch(get('/api/me'), env, me)).status, 404);
  assert.equal((await hubFetch(get('/api/hub/summary', { method: 'POST' }), env, me)).status, 404);
  assert.equal((await hubFetch(get('/api/hub/summary'), env, async () => null)).status, 401);
  const ok = await hubFetch(get('/api/hub/summary'), env, me);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('cache-control'), /no-store/);
});

let portal;
before(async () => { portal = await startPortal(); });
after(async () => { await portal?.worker.dispose(); });
test('the public host answers 404 on /api/hub/*, even signed in', async () => {
  for (const p of ['/api/hub/summary', '/api/hub/search?q=ad', '/api/hub/']) assert.equal((await portal.call(EDITOR, 'GET', p)).status, 404);
});
