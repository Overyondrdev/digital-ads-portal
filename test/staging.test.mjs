// The staging twin's safety rules: the test sign-in works only on staging (never in production), staging tools need a
// CI key or a real owner, reset/sample data, the ribbon, Slack kept in the Outbox, and the config guard rails.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { experimental_readRawConfig } from 'wrangler';
import { stagingProblems } from '../scripts/staging-rules.mjs';
import { buildFixture } from '../scripts/seed-staging.mjs';
import { TEST_PEOPLE } from '../src/test-people.js';
import { OWNER, startPortal, testKeys } from './helpers.mjs';

const KEY = 'stgkey_unit-test-key-0123456789abcdefghijklmnop';
const P = Object.fromEntries(Object.entries(TEST_PEOPLE).map(([k, v]) => [k, v.email]));

let s;
before(async () => {
  s = await startPortal({ env: 'staging', vars: { ...(await testKeys()), OWNER_EMAILS: OWNER } });
  s.sql.exec(`CREATE TABLE IF NOT EXISTS staging_test_keys (hash TEXT PRIMARY KEY, label TEXT NOT NULL, created_by TEXT NOT NULL,
    created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT)`);
  s.sql.prepare('INSERT INTO staging_test_keys (hash, label, created_by, created_at) VALUES (?, ?, ?, ?)')
    .run(createHash('sha256').update(KEY).digest('hex'), 'unit', OWNER, new Date().toISOString());
});
after(() => s?.close());

const ci = { 'x-staging-key': KEY };
async function signIn(as) {
  const r = await s.call(null, 'POST', '/__staging/test-login', { as }, ci);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.headers.get('set-cookie').split(';')[0];
}
const as = async (email, method, path, body) => s.call(null, method, path, body, { cookie: await signIn(email) });

describe('staging tools need a CI key', () => {
  test('without a key: 403 for reset, sample data and test sign-in', async () => {
    assert.equal((await s.call(null, 'POST', '/__staging/reset')).status, 403);
    assert.equal((await s.call(null, 'POST', '/__staging/fixture')).status, 403);
    assert.equal((await s.call(null, 'POST', '/__staging/test-login', { as: P.viewer })).status, 403);
    assert.equal((await s.call(null, 'POST', '/__staging/test-login', { as: P.viewer }, { 'x-staging-key': KEY + 'x' })).status, 403);
  });
  test('signed out, staging is as private as the live site', async () => {
    const page = await s.call(null, 'GET', '/');
    assert.equal(page.status, 302);
    assert.match(page.headers.get('location'), /^https:\/\/auth\.overyondrdev\.com\/login/);
    assert.equal((await s.call(null, 'GET', '/api/me')).status, 401);
    assert.equal((await s.call(null, 'GET', '/__staging/outbox.json')).status, 401);
  });
  test('only the fictional test people get a test session', async () => {
    assert.equal((await s.call(null, 'POST', '/__staging/test-login', { as: 'someone.real@overyondr.com' }, ci)).status, 400);
  });
});

describe('reset, sample data and roles', () => {
  test('reset recreates the test people with their roles', async () => {
    const r = await s.call(null, 'POST', '/__staging/reset', null, ci);
    assert.equal(r.status, 200);
    for (const p of Object.values(TEST_PEOPLE)) assert.equal((await as(p.email, 'GET', '/api/me')).body.role, p.role);
  });
  test('sample data loads; viewers see only its approved ads, editors all of them', async () => {
    const { data, blobs } = buildFixture();
    const form = new FormData();
    form.append('data', JSON.stringify(data));
    for (const b of blobs) form.append(b.key, new Blob([b.bytes], { type: b.type }), 'f');
    const r = await s.call(null, 'POST', '/__staging/fixture', form, ci);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const id = data.sets[0].id;
    const v = await as(P.viewer, 'GET', '/api/sets/' + id);
    assert.ok(v.body.ads.length > 0 && v.body.ads.every((a) => a.status === 'approved'));
    const e = await as(P.editor, 'GET', '/api/sets/' + id);
    assert.ok(e.body.ads.length > v.body.ads.length);
    const ad = v.body.ads[0];
    assert.equal((await as(P.viewer, 'GET', '/files/' + ad.r2_key)).status, 200);
  });
  test('a comment notifies editors; the Slack message goes to the Outbox, not to Slack', async () => {
    const { data } = buildFixture();
    const ad = data.ads.find((a) => a.status === 'approved');
    assert.equal((await as(P.viewer, 'POST', `/api/ads/${ad.id}/comments`, { type: 'content', body: 'Outbox test' })).status, 200);
    const out = await as(P.viewer, 'GET', '/__staging/outbox.json');
    assert.ok(out.body.items.some((m) => m.text.includes('Outbox test')));
  });
  test('every page gets the STAGING ribbon', async () => {
    const page = await as(P.viewer, 'GET', '/');
    assert.match(page.body, /aria-label="Staging"/);
    assert.match(page.body, /<title>\[STAGING\] /);
  });
  test("pages load the feedback tool's staging twin, never the live one, and are sent no-transform (no beacon)", async () => {
    for (const path of ['/', '/help']) {
      const page = await as(P.viewer, 'GET', path);
      assert.equal(page.status, 200, path);
      assert.match(page.body, /https:\/\/staging-feedback\.overyondrdev\.com\/widget\.js/, path);
      assert.doesNotMatch(page.body, /https:\/\/feedback\.overyondrdev\.com\/widget\.js/, path);
      assert.match(page.headers.get('cache-control'), /no-transform/, path);
    }
  });
});

describe('a test session is never accepted outside staging', () => {
  test('staging refuses it as the real session cookie (other key)', async () => {
    const token = (await signIn(P.admin)).split('=')[1];
    assert.equal((await s.call(null, 'GET', '/api/me', null, { cookie: 'yondr_session=' + token })).status, 401);
  });
  test('production refuses it under either cookie name, even with the staging key in its config', async () => {
    const keys = await testKeys('staging-test-prod');
    const prod = await startPortal({ vars: { OWNER_EMAILS: OWNER, ...keys } }); // production config: no STAGING flag
    try {
      const token = (await signIn(P.admin)).split('=')[1];
      for (const name of ['yondr_test_session', 'yondr_session'])
        assert.equal((await prod.call(null, 'GET', '/api/me', null, { cookie: `${name}=${token}` })).status, 401, name);
      assert.equal((await prod.call(null, 'POST', '/__staging/test-login', { as: P.admin }, ci)).status, 404);
    } finally { await prod.close(); }
  });
});

describe('config guard rails (scripts/check-staging.mjs)', () => {
  const real = () => structuredClone(experimental_readRawConfig({ config: 'wrangler.toml' }).rawConfig);
  test('the real wrangler.toml passes', () => assert.deepEqual(stagingProblems(real()), []));
  test('production with a staging var fails', () => {
    const c = real(); c.vars.STAGING = '1';
    assert.match(stagingProblems(c).join(), /production vars must not contain STAGING/);
    const d = real(); d.vars.STAGING_TEST_JWK = '{}';
    assert.match(stagingProblems(d).join(), /STAGING_TEST_JWK/);
  });
  test('staging sharing production’s database, bucket, host or name fails', () => {
    const c = real();
    c.env.staging.d1_databases[0].database_id = c.d1_databases[0].database_id;
    c.env.staging.r2_buckets[0].bucket_name = c.r2_buckets[0].bucket_name;
    c.env.staging.routes[0].pattern = c.routes[0].pattern;
    c.env.staging.name = c.name;
    const out = stagingProblems(c).join('\n');
    for (const x of ['database', 'bucket', 'host', 'Worker name']) assert.match(out, new RegExp(x));
  });
  test('the brand fonts bucket is the one both may bind, and only as YONDR_FONTS', () => {
    const c = real();
    assert.ok(c.r2_buckets.some((b) => b.binding === 'YONDR_FONTS') && c.env.staging.r2_buckets.some((b) => b.binding === 'YONDR_FONTS'));
    c.env.staging.r2_buckets.find((b) => b.binding === 'YONDR_FONTS').binding = 'FONTS';
    assert.match(stagingProblems(c).join('\n'), /yondr-v1-licensed-fonts may only be bound as YONDR_FONTS/);
    const d = real();
    d.env.staging.r2_buckets = d.env.staging.r2_buckets.filter((b) => b.binding === 'YONDR_FONTS');
    assert.match(stagingProblems(d).join('\n'), /env.staging needs its own bucket/);
  });
  test('staging with email, crons, Slack, public URLs or a private key fails', () => {
    const e = real();
    e.env.staging.vars.RESEND_API_KEY = 'x';
    e.env.staging.triggers = { crons: ['0 9 * * *'] };
    const eo = stagingProblems(e).join('\n');
    assert.match(eo, /email/); assert.match(eo, /crons/);
  });
  test('staging with Slack, public URLs or a private key fails', () => {
    const c = real();
    c.env.staging.vars.SLACK_WEBHOOK_URL = 'x';
    c.env.staging.workers_dev = true;
    c.env.staging.vars.STAGING_TEST_JWK = '{"d":"secret","kid":"x"}';
    const out = stagingProblems(c).join('\n');
    assert.match(out, /Slack/); assert.match(out, /workers_dev/); assert.match(out, /PUBLIC key/);
  });
});
