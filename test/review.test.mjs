// CSRF protection and the review flow, through the real Worker (see helpers.mjs): the header + Origin rule, a reviewer
// per campaign, who is told (bell and email), the cross-campaign review queue, reminders and the settings.
// Email is checked on the staging twin, where every email lands in the Outbox (nothing can be sent from a test).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ADMIN, EDITOR, EDITOR2, OWNER, VIEWER, arrange, startPortal, testKeys } from './helpers.mjs';

let p;
before(async () => {
  p = await startPortal({ vars: { DEV_EMAIL: OWNER, OWNER_EMAILS: OWNER } });
  arrange(p.sql);
});
after(() => p?.close());

const bell = (email, kind) => p.sql.prepare('SELECT * FROM notifications WHERE email = ? AND kind = ? ORDER BY id').all(email, kind);
const clearBell = () => p.sql.exec('DELETE FROM notifications');

describe('CSRF: changes need the app’s header and this site’s Origin', () => {
  test('without X-Yondr-Ads: 403, nothing changes', async () => {
    const r = await p.call(EDITOR, 'PATCH', '/api/ads/camp-review', { status: 'approved' }, { 'x-yondr-ads': null });
    assert.equal(r.status, 403);
    assert.match(r.body.error, /didn’t come from the ad library/);
    assert.equal(p.sql.prepare("SELECT status FROM ads WHERE id = 'camp-review'").get().status, 'in_review');
  });
  test('from another site (Origin), even with the header: 403', async () => {
    assert.equal((await p.call(EDITOR, 'POST', '/api/sets', { name: 'Evil' }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await p.call(VIEWER, 'POST', '/api/ads/camp-ok/comments', { body: 'x' }, { origin: 'https://ads.overyondrdev.com.evil.example' })).status, 403);
  });
  test('without an Origin: 403', async () => {
    assert.equal((await p.call(EDITOR, 'DELETE', '/api/ads/camp-review', null, { origin: null })).status, 403);
  });
  test('reads need no header; signed-out changes are still a 401', async () => {
    assert.equal((await p.call(VIEWER, 'GET', '/api/sets')).status, 200);
    const anon = await startPortal({ vars: { OWNER_EMAILS: OWNER } });
    try {
      assert.equal((await anon.call(null, 'POST', '/api/sets', { name: 'x' }, { 'x-yondr-ads': null })).status, 401);
    } finally { await anon.close(); }
  });
  test('with the header and this Origin: allowed', async () => {
    assert.equal((await p.call(VIEWER, 'POST', '/api/ads/camp-ok/comments', { body: 'Fine' })).status, 200);
  });
});

describe('a reviewer per campaign', () => {
  test('defaults to none; only an editor or admin can be the reviewer', async () => {
    assert.equal((await p.call(EDITOR, 'GET', '/api/sets/camp')).body.set.reviewer_email, null);
    const bad = await p.call(EDITOR, 'PATCH', '/api/sets/camp', { reviewer_email: VIEWER });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /can’t approve ads yet/);
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/sets/camp', { reviewer_email: 'not-an-email' })).status, 400);
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/sets/camp', { reviewer_email: EDITOR2 })).status, 200);
    assert.equal((await p.call(VIEWER, 'GET', '/api/sets')).body.sets.find((s) => s.id === 'camp').reviewer_email, EDITOR2);
  });
  test('review requests go to the reviewer only', async () => {
    clearBell();
    assert.equal((await p.call(EDITOR, 'POST', '/api/sets/camp/rerendered', { kind: 'upload', count: 2 })).status, 200);
    assert.equal(bell(EDITOR2, 'review_needed').length, 1);
    assert.equal(bell(ADMIN, 'review_needed').length, 0);
    assert.equal(bell(OWNER, 'review_needed').length, 0);
  });
  test('when the reviewer made the ads, every editor is asked (they can’t be the only one)', async () => {
    clearBell();
    await p.call(EDITOR2, 'POST', '/api/sets/camp/rerendered', { count: 1 });
    assert.equal(bell(EDITOR, 'review_needed').length, 1);
    assert.equal(bell(ADMIN, 'review_needed').length, 1);
  });
  test('no reviewer: every editor and admin, as before', async () => {
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/sets/camp', { reviewer_email: '' })).status, 200);
    clearBell();
    await p.call(EDITOR, 'POST', '/api/sets/camp/rerendered', { count: 1 });
    for (const e of [EDITOR2, ADMIN, OWNER]) assert.equal(bell(e, 'review_needed').length, 1, e);
    assert.equal(bell(VIEWER, 'review_needed').length, 0);
  });
});

describe('who hears the outcome', () => {
  test('approved: the uploader and whoever last re-rendered, not the approver', async () => {
    clearBell();
    // camp-rerendered: uploaded by Erin, re-rendered by Eddie.
    assert.equal((await p.call(ADMIN, 'PATCH', '/api/ads/camp-rerendered', { status: 'approved' })).status, 200);
    assert.equal(bell(EDITOR2, 'approved').length, 1);
    assert.equal(bell(EDITOR, 'approved').length, 1);
    assert.equal(bell(ADMIN, 'approved').length, 0);
    // Setting the same status again tells nobody.
    await p.call(ADMIN, 'PATCH', '/api/ads/camp-rerendered', { status: 'approved' });
    assert.equal(bell(EDITOR2, 'approved').length, 1);
  });
  test('bulk approve: one note per author about their own ads', async () => {
    clearBell();
    p.sql.exec("UPDATE ads SET status = 'in_review' WHERE id IN ('camp-review', 'camp-by-erin')");
    assert.equal((await p.call(ADMIN, 'PATCH', '/api/ads', { ids: ['camp-review', 'camp-by-erin'], status: 'approved' })).status, 200);
    assert.equal(bell(EDITOR, 'approved').length, 1);
    assert.match(bell(EDITOR, 'approved')[0].text, /Ad camp-review/);
    assert.equal(bell(EDITOR2, 'approved').length, 1);
    assert.match(bell(EDITOR2, 'approved')[0].text, /Ad camp-by-erin/);
  });
  test('needs changes: editors’ bell as before, and the authors', async () => {
    clearBell();
    assert.equal((await p.call(EDITOR2, 'PATCH', '/api/ads/camp-review', { status: 'needs_changes' })).status, 200);
    assert.equal(bell(EDITOR, 'changes_requested').length, 1);
    assert.equal(bell(ADMIN, 'changes_requested').length, 1);
    assert.equal(bell(EDITOR2, 'changes_requested').length, 0);
  });
  test('no Resend key: nothing is emailed (no email_log rows) and the settings say so', async () => {
    assert.equal(p.sql.prepare('SELECT COUNT(*) AS n FROM email_log').get().n, 0);
    const s = (await p.call(ADMIN, 'GET', '/api/settings')).body;
    assert.deepEqual(s.email, { configured: false, staging: false });
  });
});

describe('the review queue (GET /api/review)', () => {
  before(() => {
    p.sql.exec("UPDATE ads SET status = 'in_review' WHERE id IN ('camp-review', 'camp-by-erin', 'camp-rerendered')");
    p.sql.exec("UPDATE ads SET updated_at = '2026-11-20T09:00:00.000Z' WHERE id = 'camp-by-erin'");
    p.sql.exec("UPDATE ads SET updated_at = '2026-11-25T09:00:00.000Z' WHERE id = 'camp-rerendered'");
    p.sql.exec("UPDATE ads SET updated_at = '2026-11-28T09:00:00.000Z' WHERE id = 'camp-review'");
  });
  test('editors: every ad in review, oldest first, with how long it has waited', async () => {
    const r = await p.call(EDITOR, 'GET', '/api/review');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.ads.map((a) => a.id), ['camp-by-erin', 'camp-rerendered', 'camp-review']);
    assert.ok(r.body.ads[0].waiting_days >= r.body.ads[2].waiting_days);
    assert.equal(r.body.ads[0].set_name, 'Camp');
  });
  test('viewers: 403', async () => assert.equal((await p.call(VIEWER, 'GET', '/api/review')).status, 403));
  test('deleted ads and archived campaigns are left out', async () => {
    p.sql.exec("UPDATE ads SET removed_at = '2026-12-01' WHERE id = 'camp-review'");
    assert.ok(!(await p.call(EDITOR, 'GET', '/api/review')).body.ads.some((a) => a.id === 'camp-review'));
    p.sql.exec("UPDATE ads SET removed_at = NULL WHERE id = 'camp-review'");
  });
  test('the Campaigns page gives editors the count and the oldest', async () => {
    const s = (await p.call(EDITOR, 'GET', '/api/sets')).body.sets.find((x) => x.id === 'camp');
    assert.equal(s.in_review, 3);
    assert.equal(s.oldest_review, '2026-11-20T09:00:00.000Z');
  });
  test('/review is an app page', async () => {
    const r = await p.call(EDITOR, 'GET', '/review');
    assert.equal(r.status, 200);
    assert.match(r.body, /data-view="review"/);
  });
});

describe('settings: email (the reminder is no longer a setting)', () => {
  test('defaults: email on; reminder_days is retired (the platform rule fixes reminders at 2 and 5 working days)', async () => {
    const s = (await p.call(VIEWER, 'GET', '/api/settings')).body;
    assert.equal(s.settings.email_notifications, true);
    assert.equal('reminder_days' in s.settings, false);
    assert.equal('reminder_days' in s.about, false);
  });
  test('admins change them; values are checked; editors can’t; an old reminder_days is ignored', async () => {
    assert.equal((await p.call(ADMIN, 'PUT', '/api/settings', { email_notifications: 'yes' })).status, 400);
    assert.equal((await p.call(ADMIN, 'PUT', '/api/settings', { reminder_days: 5 })).status, 400);
    assert.equal((await p.call(EDITOR, 'PUT', '/api/settings', { email_notifications: false })).status, 403);
    assert.equal((await p.call(ADMIN, 'PUT', '/api/settings', { email_notifications: true })).status, 200);
    p.sql.exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('reminder_days', '7')");
    assert.equal((await p.call(VIEWER, 'GET', '/api/settings')).status, 200);
  });
});

// ------------------------------------------------------------------ email, on the staging twin (the Outbox)
describe('email (staging: kept in the Outbox)', () => {
  const KEY = 'stgkey_review-unit-test-key-0123456789abcdefghij';
  const ci = { 'x-staging-key': KEY };
  let s;
  before(async () => {
    s = await startPortal({ env: 'staging', vars: { ...(await testKeys()), OWNER_EMAILS: OWNER } });
    s.sql.exec(`CREATE TABLE IF NOT EXISTS staging_test_keys (hash TEXT PRIMARY KEY, label TEXT NOT NULL, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT)`);
    s.sql.prepare('INSERT INTO staging_test_keys (hash, label, created_by, created_at) VALUES (?, ?, ?, ?)')
      .run(createHash('sha256').update(KEY).digest('hex'), 'unit', OWNER, new Date().toISOString());
    arrange(s.sql);
  });
  after(() => s?.close());
  const cookies = {};
  async function as(email, method, path, body) {
    if (!cookies[email]) cookies[email] = (await s.call(null, 'POST', '/__staging/test-login', { as: email }, ci)).headers.get('set-cookie').split(';')[0];
    return s.call(null, method, path, body, { cookie: cookies[email], origin: 'http://localhost' });
  }
  const emails = async () => {
    // Sending runs after the response (waitUntil): give it a moment.
    await new Promise((r) => setTimeout(r, 300));
    return (await as(VIEWER, 'GET', '/__staging/outbox.json')).body.items.filter((m) => m.channel === 'email');
  };
  const to = (list, email) => list.filter((m) => m.text.startsWith('To: ' + email + '\n'));

  test('review requested: an email to the campaign reviewer, from ads@overyondrdev.com, linking the staging queue', async () => {
    assert.equal((await as(EDITOR, 'PATCH', '/api/sets/camp', { reviewer_email: EDITOR2 })).status, 200);
    assert.equal((await as(EDITOR, 'POST', '/api/sets/camp/rerendered', { kind: 'upload', count: 3 })).status, 200);
    const out = await emails();
    const m = to(out, EDITOR2);
    assert.equal(m.length, 1);
    assert.match(m[0].text, /From: Yondr Ad Library \(staging\) <ads@overyondrdev\.com>/);
    assert.match(m[0].text, /Subject: 3 ads need your review: Camp/);
    assert.equal(m[0].link, 'https://staging-ads.overyondrdev.com/review?campaign=camp');
    assert.equal(to(out, ADMIN).length, 0);
  });
  test('needs changes: an email to the uploader (an ask); approved: the bell only', async () => {
    assert.equal((await as(EDITOR2, 'PATCH', '/api/ads/camp-review', { status: 'approved' })).status, 200);
    assert.equal((await as(EDITOR2, 'PATCH', '/api/ads/camp-changes', { status: 'in_review' })).status, 200);
    assert.equal((await as(EDITOR2, 'PATCH', '/api/ads/camp-changes', { status: 'needs_changes' })).status, 200);
    const out = to(await emails(), EDITOR);
    assert.ok(!out.some((m) => /Subject: Approved/.test(m.text)));
    assert.ok(s.sql.prepare("SELECT COUNT(*) AS n FROM notifications WHERE email = ? AND kind = 'approved'").get(EDITOR).n >= 1);
    assert.ok(out.some((m) => /Subject: Changes requested: Ad camp-changes/.test(m.text)));
  });
  test('an admin can turn email off; the bell still works', async () => {
    assert.equal((await as(ADMIN, 'PUT', '/api/settings', { email_notifications: false })).status, 200);
    const before = (await emails()).length;
    await as(EDITOR2, 'PATCH', '/api/ads/camp-review', { status: 'in_review' });
    await as(EDITOR2, 'PATCH', '/api/ads/camp-review', { status: 'needs_changes' });
    assert.equal((await emails()).length, before);
    assert.ok(s.sql.prepare("SELECT COUNT(*) AS n FROM notifications WHERE email = ? AND kind = 'changes_requested'").get(EDITOR).n >= 1);
    assert.equal((await as(ADMIN, 'PUT', '/api/settings', { email_notifications: true })).status, 200);
  });
  test('reminders: the reviewer, never the ad’s own author; at most two per ask (test/email.test.mjs has the rest)', async () => {
    s.sql.exec("UPDATE ads SET status = 'in_review', updated_at = '2026-11-25T09:00:00.000Z' WHERE id IN ('camp-review', 'camp-by-erin')");
    assert.equal((await s.call(null, 'POST', '/__staging/reminders', {}, { 'x-staging-key': 'wrong-key-0123456789abcdefghijklmnop' })).status, 403);
    const r = await s.call(null, 'POST', '/__staging/reminders', {}, ci);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.reminded >= 1);
    const erin = to(await emails(), EDITOR2).filter((x) => /Subject: Reminder/.test(x.text));
    assert.equal(erin.length, 1);
    assert.ok(!/camp-by-erin/.test(erin[0].text), 'Erin isn’t reminded about her own ad');
    await s.call(null, 'POST', '/__staging/reminders', {}, ci);   // the second (and last)
    await s.call(null, 'POST', '/__staging/reminders', {}, ci);
    assert.equal((await s.call(null, 'POST', '/__staging/reminders', {}, ci)).body.reminded, 0);
    assert.ok(to(await emails(), EDITOR2).filter((x) => /Subject: Reminder/.test(x.text)).length <= 2);
  });
});
