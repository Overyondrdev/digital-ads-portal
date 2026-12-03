// The ad library's rules, through the real Worker (see helpers.mjs): who sees which ads, "a different person must
// approve", delete = archive (nothing erased, admins restore), process settings, and that production has no staging.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, EDITOR, EDITOR2, OWNER, VIEWER, arrange, pngForm, startPortal } from './helpers.mjs';

let p, ids;
before(async () => {
  p = await startPortal({ vars: { DEV_EMAIL: OWNER, OWNER_EMAILS: OWNER } });
  ids = arrange(p.sql);
});
after(() => p?.close());

const adIds = (r) => r.body.ads.map((a) => a.id).sort();
const setting = (value) => p.call(ADMIN, 'PUT', '/api/settings', { separate_reviewer: value });

describe('viewers only receive approved ads', () => {
  test('a campaign: only approved ads, and no comments, reviews or placement links of others', async () => {
    const r = await p.call(VIEWER, 'GET', '/api/sets/camp');
    assert.equal(r.status, 200);
    assert.deepEqual(adIds(r), ['camp-ok']);
    assert.doesNotMatch(JSON.stringify(r.body), /Secret draft note|camp-review|camp-changes/);
    assert.equal(r.body.campaigns[0].ad_count, 1);
  });
  test('editors and admins still get every ad', async () => {
    for (const who of [EDITOR, ADMIN]) assert.deepEqual(adIds(await p.call(who, 'GET', '/api/sets/camp')),
      ['camp-archived', 'camp-by-erin', 'camp-changes', 'camp-ok', 'camp-rerendered', 'camp-review']);
  });
  test('the Campaigns page counts only approved ads for viewers', async () => {
    const v = (await p.call(VIEWER, 'GET', '/api/sets')).body.sets.find((s) => s.id === 'camp');
    assert.deepEqual([v.ad_count, v.approved, v.in_review, v.needs_changes], [1, 1, 0, 0]);
    assert.equal(v.cover.id, 'camp-ok');
    const e = (await p.call(EDITOR, 'GET', '/api/sets')).body.sets.find((s) => s.id === 'camp');
    assert.ok(e.in_review >= 1 && e.needs_changes === 1);
  });
  test('comments of an ad in review: 404 for viewers (read and write)', async () => {
    assert.equal((await p.call(VIEWER, 'GET', '/api/ads/camp-review/comments')).status, 404);
    assert.equal((await p.call(VIEWER, 'POST', '/api/ads/camp-review/comments', { body: 'hi' })).status, 404);
    assert.equal((await p.call(VIEWER, 'GET', '/api/ads/camp-ok/comments')).status, 200);
    assert.equal((await p.call(EDITOR, 'GET', '/api/ads/camp-review/comments')).status, 200);
  });
  test('placements CSV lists only approved ads for viewers', async () => {
    const v = await p.call(VIEWER, 'GET', '/api/sets/camp/placements.csv');
    assert.match(v.body, /camp-ok/);
    assert.doesNotMatch(v.body, /camp-review/);
    assert.match((await p.call(EDITOR, 'GET', '/api/sets/camp/placements.csv')).body, /camp-review/);
  });
  test('downloads are only recorded for ads the person may see', async () => {
    await p.call(VIEWER, 'POST', '/api/downloads', { ids: ['camp-ok', 'camp-review'] });
    const rows = p.sql.prepare('SELECT ad_id FROM downloads WHERE email = ?').all(VIEWER).map((r) => r.ad_id);
    assert.deepEqual(rows, ['camp-ok']);
  });
  test('files: an ad that is not approved is a 404 for viewers until it is approved', async () => {
    const up = await p.call(EDITOR, 'POST', '/api/sets/camp/ads', pngForm({ title: 'Viewer file test' }));
    assert.equal(up.status, 201);
    const key = p.sql.prepare('SELECT r2_key FROM ads WHERE id = ?').get(up.body.id).r2_key;
    assert.equal((await p.call(VIEWER, 'GET', '/files/' + key)).status, 404);
    assert.equal((await p.call(EDITOR, 'GET', '/files/' + key)).status, 200);
    assert.equal((await p.call(EDITOR2, 'PATCH', '/api/ads/' + up.body.id, { status: 'approved' })).status, 200);
    assert.equal((await p.call(VIEWER, 'GET', '/files/' + key)).status, 200);
  });
  test('signed out: files and the API answer 401, pages go to the sign-in', async () => {
    const q = await startPortal({ vars: { OWNER_EMAILS: OWNER } }); // no DEV_EMAIL: the real sign-in check
    try {
      assert.equal((await q.call(null, 'GET', '/api/sets')).status, 401);
      assert.equal((await q.call(null, 'GET', '/files/sets/camp/x.png')).status, 401);
      const page = await q.call(null, 'GET', '/');
      assert.equal(page.status, 302);
      assert.match(page.headers.get('location'), /^https:\/\/auth\.overyondrdev\.com\/login\?return=/);
      assert.equal((await q.call(null, 'GET', '/__staging/')).status, 404, 'no staging tools in production');
      assert.equal((await q.call(null, 'POST', '/__staging/reset')).status, 404);
      assert.equal((await q.call(null, 'POST', '/__staging/test-login', { as: VIEWER })).status, 404);
    } finally { await q.close(); }
  });
});

describe('a different person must approve (setting, default off)', () => {
  test('default: off, so editors can approve their own ads (today’s behaviour)', async () => {
    const r = await p.call(VIEWER, 'GET', '/api/settings');
    assert.equal(r.body.settings.separate_reviewer, false);
    assert.equal(r.body.defaults.separate_reviewer, false);
    p.sql.prepare("UPDATE ads SET status = 'in_review' WHERE id = 'camp-review'").run();
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/ads/camp-review', { status: 'approved' })).status, 200);
    p.sql.prepare("UPDATE ads SET status = 'in_review' WHERE id = 'camp-review'").run();
  });
  test('only admins can change it, and the change is logged', async () => {
    assert.equal((await p.call(EDITOR, 'PUT', '/api/settings', { separate_reviewer: true })).status, 403);
    assert.equal((await p.call(ADMIN, 'PUT', '/api/settings', { separate_reviewer: 'yes' })).status, 400);
    const r = await setting(true);
    assert.equal(r.status, 200);
    assert.equal(r.body.settings.separate_reviewer, true);
    assert.equal(r.body.about.separate_reviewer.updated_by, ADMIN);
    assert.ok(p.sql.prepare("SELECT 1 FROM activity WHERE action = 'setting_changed' AND actor = ?").get(ADMIN));
    assert.equal((await p.call(EDITOR, 'GET', '/api/me')).body.settings.separate_reviewer, true);
  });
  test('on: nobody approves an ad they uploaded', async () => {
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/ads/camp-review', { status: 'approved' })).status, 403);
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/ads', { ids: ['camp-review'], status: 'approved', set_id: 'camp' })).status, 403);
    // …but may still set other statuses and edit other fields.
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/ads/camp-review', { status: 'needs_changes' })).status, 200);
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/ads/camp-ok', { title: 'Renamed', status: 'approved' })).status, 200, 'already approved: saving is fine');
  });
  test('on: nor an ad they last re-rendered or replaced', async () => {
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/ads/camp-rerendered', { status: 'approved' })).status, 403);
    assert.equal((await p.call(EDITOR2, 'PATCH', '/api/ads/camp-rerendered', { status: 'approved' })).status, 403, 'the uploader neither');
    assert.equal((await p.call(ADMIN, 'PATCH', '/api/ads/camp-rerendered', { status: 'approved' })).status, 200);
  });
  test('on: another editor can approve, singly and in bulk', async () => {
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/ads', { ids: ['camp-by-erin'], status: 'approved' })).status, 200);
    assert.equal((await p.call(EDITOR2, 'PATCH', '/api/ads/camp-review', { status: 'approved' })).status, 200);
  });
  test('on: an upload cannot start as Approved', async () => {
    assert.equal((await p.call(EDITOR, 'POST', '/api/sets/camp/ads', pngForm({ status: 'approved' }))).status, 403);
    assert.equal((await p.call(EDITOR, 'POST', '/api/sets/camp/ads', pngForm({ status: 'in_review' }))).status, 201);
  });
  test('off again: own approvals work', async () => {
    await setting(false);
    assert.equal((await p.call(EDITOR, 'POST', '/api/sets/camp/ads', pngForm({ status: 'approved' }))).status, 201);
  });
});

describe('delete = archive: nothing is erased, admins restore', () => {
  test('deleting an ad hides it but keeps the row, its comments, links and file', async () => {
    const up = await p.call(EDITOR, 'POST', '/api/sets/camp/ads', pngForm({ title: 'To delete' }));
    const key = p.sql.prepare('SELECT r2_key FROM ads WHERE id = ?').get(up.body.id).r2_key;
    await p.call(EDITOR2, 'POST', '/api/downloads', { ids: [up.body.id] });
    assert.equal((await p.call(VIEWER, 'DELETE', '/api/ads/' + up.body.id)).status, 403);
    assert.equal((await p.call(EDITOR2, 'DELETE', '/api/ads/' + up.body.id)).status, 403, 'not the uploader');
    assert.equal((await p.call(EDITOR, 'DELETE', '/api/ads/' + up.body.id)).status, 200);
    const row = p.sql.prepare('SELECT removed_at, removed_by FROM ads WHERE id = ?').get(up.body.id);
    assert.ok(row.removed_at);
    assert.equal(row.removed_by, EDITOR);
    assert.ok(!adIds(await p.call(EDITOR, 'GET', '/api/sets/camp')).includes(up.body.id));
    assert.equal((await p.call(EDITOR, 'GET', '/files/' + key)).status, 404, 'hidden from editors');
    assert.equal((await p.call(ADMIN, 'GET', '/files/' + key)).status, 200, 'the file is kept in R2');
    assert.equal((await p.call(EDITOR, 'PATCH', '/api/ads/' + up.body.id, { title: 'x' })).status, 404);
    assert.equal((await p.call(EDITOR, 'DELETE', '/api/ads/' + up.body.id)).status, 404);

    // Admins see it in Deleted items and restore it; editors can't.
    assert.equal((await p.call(EDITOR, 'GET', '/api/archive')).status, 403);
    assert.equal((await p.call(EDITOR, 'POST', '/api/archive/restore', { kind: 'ad', id: up.body.id })).status, 403);
    const list = await p.call(ADMIN, 'GET', '/api/archive');
    assert.ok(list.body.ads.some((a) => a.id === up.body.id));
    const back = await p.call(ADMIN, 'POST', '/api/archive/restore', { kind: 'ad', id: up.body.id });
    assert.equal(back.status, 200);
    assert.ok(!back.body.ads.some((a) => a.id === up.body.id));
    assert.ok(adIds(await p.call(EDITOR, 'GET', '/api/sets/camp')).includes(up.body.id));
    assert.equal(p.sql.prepare('SELECT COUNT(*) AS n FROM downloads WHERE ad_id = ?').get(up.body.id).n, 1, 'history kept');
    assert.equal((await p.call(ADMIN, 'POST', '/api/archive/restore', { kind: 'ad', id: up.body.id })).status, 404, 'not deleted any more');
  });
  test('an admin deletes any ad; comments and placement links survive', async () => {
    assert.equal((await p.call(ADMIN, 'DELETE', '/api/ads/camp-review')).status, 200);
    assert.equal(p.sql.prepare("SELECT COUNT(*) AS n FROM comments WHERE ad_id = 'camp-review'").get().n, 1);
    assert.equal(p.sql.prepare("SELECT COUNT(*) AS n FROM campaign_ads WHERE ad_id = 'camp-review'").get().n, 1);
    const csv = (await p.call(EDITOR, 'GET', '/api/sets/camp/placements.csv')).body;
    assert.doesNotMatch(csv, /camp-review/);
    await p.call(ADMIN, 'POST', '/api/archive/restore', { kind: 'ad', id: 'camp-review' });
  });
  test('supporting files: delete keeps the row and the file; admins restore', async () => {
    const key = 'sets/camp/files/brief.pdf';
    assert.equal((await p.call(EDITOR, 'DELETE', '/api/sets/camp/files/' + encodeURIComponent(key))).status, 200);
    assert.ok(p.sql.prepare('SELECT removed_at FROM set_files WHERE r2_key = ?').get(key).removed_at);
    assert.equal((await p.call(EDITOR, 'GET', '/api/sets/camp')).body.files.length, 0);
    assert.equal((await p.call(VIEWER, 'GET', '/files/' + key)).status, 404);
    assert.equal((await p.call(ADMIN, 'POST', '/api/archive/restore', { kind: 'file', id: key })).status, 200);
    assert.equal((await p.call(EDITOR, 'GET', '/api/sets/camp')).body.files.length, 1);
  });
  test('placements: delete keeps the row and its ad links; admins restore', async () => {
    assert.equal((await p.call(EDITOR, 'DELETE', `/api/sets/camp/placements/${ids.placement}`)).status, 200);
    assert.ok(p.sql.prepare('SELECT removed_at FROM campaigns WHERE id = ?').get(ids.placement).removed_at);
    assert.equal(p.sql.prepare('SELECT COUNT(*) AS n FROM campaign_ads WHERE campaign_id = ?').get(ids.placement).n, 2);
    assert.equal((await p.call(EDITOR, 'GET', '/api/sets/camp')).body.campaigns.length, 0);
    assert.equal((await p.call(EDITOR, 'PATCH', `/api/sets/camp/placements/${ids.placement}`, { name: 'x' })).status, 404);
    assert.equal((await p.call(ADMIN, 'POST', '/api/archive/restore', { kind: 'placement', id: ids.placement })).status, 200);
    assert.equal((await p.call(EDITOR, 'GET', '/api/sets/camp')).body.campaigns.length, 1);
  });
  test('nothing was ever deleted from the database', async () => {
    assert.equal(p.sql.prepare("SELECT COUNT(*) AS n FROM activity WHERE action IN ('ad_deleted', 'ad_restored', 'file_deleted', 'file_restored', 'placement_deleted', 'placement_restored')").get().n >= 8, true);
    assert.equal(p.sql.prepare("SELECT COUNT(*) AS n FROM set_files").get().n, 1);
  });
});
