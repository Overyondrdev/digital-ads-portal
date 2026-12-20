// The platform's email rule (handbook 06 "Emails to people"), in the ad library: the pure rules (src/email-rules.js)
// and the whole flow through the real Worker on the staging twin, where every email lands in the Outbox.
//   own action · one email per item per hour (not for asks) · asks right away and not switchable · mention delay and bundle ·
//   daily mention cap · reminders (two at most, working hours) · summary off by default, never empty ·
//   List-Unsubscribe headers · the one-click endpoint's signature check.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ADMIN, EDITOR, EDITOR2, OWNER, VIEWER, arrange, startPortal, testKeys } from './helpers.mjs';
import { hourlyDue, isWorkingTime, mapPrefs, nextAskSlot, nyMidnight, parseMentions, planMentions, reminderDue, roundupDue, workingDaysSince } from '../src/email-rules.js';

// ------------------------------------------------------------------ pure rules
describe('rules: New York working time', () => {
  test('working days between two times (Mon–Fri, New York dates)', () => {
    assert.equal(workingDaysSince('2026-12-21T15:00:00Z', new Date('2026-12-21T22:00:00Z')), 0); // same Monday
    assert.equal(workingDaysSince('2026-12-21T15:00:00Z', new Date('2026-12-23T14:00:00Z')), 2); // Mon → Wed
    assert.equal(workingDaysSince('2026-12-18T15:00:00Z', new Date('2026-12-21T14:00:00Z')), 1); // Fri → Mon
    assert.equal(workingDaysSince('2026-12-18T15:00:00Z', new Date('2026-12-25T14:00:00Z')), 5); // Fri → next Fri
    // 02:00 UTC on Tuesday is still Monday evening in New York.
    assert.equal(workingDaysSince('2026-12-21T15:00:00Z', new Date('2026-12-22T02:00:00Z')), 0);
  });
  test('reminders and summaries: working days, 8:00–18:00 New York', () => {
    assert.equal(isWorkingTime(new Date('2026-12-21T13:00:00Z')), true);   // Mon 8:00 EST
    assert.equal(isWorkingTime(new Date('2026-12-21T12:59:00Z')), false);  // 7:59
    assert.equal(isWorkingTime(new Date('2026-12-21T23:00:00Z')), false);  // 18:00
    assert.equal(isWorkingTime(new Date('2026-12-19T15:00:00Z')), false);  // Saturday
    assert.equal(isWorkingTime(new Date('2026-07-06T12:30:00Z')), true);   // Mon 8:30 EDT
  });
  test('midnight in New York (for "per day")', () => {
    assert.equal(nyMidnight('2026-12-21T15:00:00Z'), '2026-12-21T05:00:00.000Z');
    assert.equal(nyMidnight('2026-07-06T15:00:00Z'), '2026-07-06T04:00:00.000Z');
    assert.equal(nyMidnight('2026-12-22T03:00:00Z'), '2026-12-21T05:00:00.000Z');
  });
});

describe('rules: reminders, mentions, summaries', () => {
  test('at most two reminders per ask: after 2 and 5 working days', () => {
    assert.equal(reminderDue(1, 0), 0);
    assert.equal(reminderDue(2, 0), 1);
    assert.equal(reminderDue(4, 1), 0);
    assert.equal(reminderDue(5, 1), 2);
    assert.equal(reminderDue(9, 0), 1);   // late start: one at a time, never two at once
    assert.equal(reminderDue(30, 2), 0);  // never a third
  });
  test('@mentions: short names and full addresses in allowed domains only', () => {
    assert.deepEqual(parseMentions('@dana.lee have a look, cc @Eve@overyondr.com. Not me@overyondr.com or @bob@gmail.com. @dana.lee'),
      ['dana.lee@overyondr.com', 'eve@overyondr.com']);
    assert.deepEqual(parseMentions('thanks @erin.'), ['erin@overyondr.com']);
    assert.deepEqual(parseMentions('no mentions here'), []);
  });
  test('mentions: wait 10 minutes; 3+ pending = one email; the daily cap', () => {
    const now = new Date('2026-12-21T15:00:00Z');
    const row = (id, mins) => ({ id, due_at: new Date(now.getTime() + mins * 60_000).toISOString() });
    assert.deepEqual(planMentions([row(1, 5)], 0, now).wait.map((r) => r.id), [1]);
    assert.deepEqual(planMentions([row(1, -1), row(2, 3), row(3, 4)], 0, now).emails.map((g) => g.map((r) => r.id)), [[1, 2, 3]]);
    const two = planMentions([row(1, -2), row(2, 3)], 0, now);
    assert.deepEqual(two.emails.map((g) => g.map((r) => r.id)), [[1]]);
    assert.deepEqual(two.wait.map((r) => r.id), [2]);
    const capped = planMentions([row(1, -2), row(2, -1)], 9, now);
    assert.equal(capped.emails.length, 1);
    assert.deepEqual(capped.toSummary.map((r) => r.id), [2]);
    assert.deepEqual(planMentions([row(1, -3), row(2, -2), row(3, -1)], 10, now).toSummary.map((r) => r.id), [1, 2, 3]);
  });
  test('each person’s choices: defaults, and older settings map over without loss', () => {
    assert.deepEqual(Object.fromEntries(Object.entries(mapPrefs(null)).filter(([k]) => !k.startsWith('last'))),
      { asks: 'now', mentions: 'now', other: 'off', roundup_hour: 9, roundup_day: 1, workdays_only: true });
    const old = mapPrefs({ mentions: 0, summary_hour: 15, last_summary_at: '2026-12-18T20:00:00Z' });
    assert.equal(old.mentions, 'off');
    assert.equal(old.other, 'daily');
    assert.equal(old.roundup_hour, 15);
    assert.equal(old.last_other_roundup_at, '2026-12-18T20:00:00Z');
    assert.equal(mapPrefs({ mentions: 1, summary_hour: null }).other, 'off');
    assert.equal(mapPrefs({ mentions: 0, mentions_mode: 'hourly' }).mentions, 'hourly');   // a choice wins over the old column
  });
  test('roundups: daily at the hour (working days unless turned off), weekly on the day; once a day', () => {
    const mon9 = new Date('2026-12-21T14:10:00Z'), sat9 = new Date('2026-12-19T14:10:00Z'), tue9 = new Date('2026-12-22T14:10:00Z');
    const p = { roundup_hour: 9, roundup_day: 1, workdays_only: true };
    assert.equal(roundupDue('off', p, null, mon9), false);
    assert.equal(roundupDue('daily', p, null, mon9), true);
    assert.equal(roundupDue('daily', { ...p, roundup_hour: 10 }, null, mon9), false);
    assert.equal(roundupDue('daily', p, '2026-12-21T14:00:00Z', mon9), false);
    assert.equal(roundupDue('daily', p, null, sat9), false);
    assert.equal(roundupDue('daily', { ...p, workdays_only: false }, null, sat9), true);
    assert.equal(roundupDue('weekly', p, null, mon9), true);
    assert.equal(roundupDue('weekly', p, null, tue9), false);
    assert.equal(roundupDue('weekly', { ...p, roundup_day: 6 }, null, sat9), true);
    assert.equal(roundupDue('daily', { ...p, roundup_hour: 18 }, null, new Date('2026-12-21T23:05:00Z')), true);   // 18:00 Eastern
  });
  test('asks twice a day: the next 9:00 or 14:00 Eastern on a working day', () => {
    assert.equal(nextAskSlot(new Date('2026-12-21T12:00:00Z')), '2026-12-21T14:00:00.000Z');   // Mon 7:00 → 9:00
    assert.equal(nextAskSlot(new Date('2026-12-21T15:00:00Z')), '2026-12-21T19:00:00.000Z');   // Mon 10:00 → 14:00
    assert.equal(nextAskSlot(new Date('2026-12-21T19:30:00Z')), '2026-12-22T14:00:00.000Z');   // Mon 14:30 → Tue 9:00
    assert.equal(nextAskSlot(new Date('2026-12-18T20:00:00Z')), '2026-12-21T14:00:00.000Z');   // Fri 15:00 → Mon 9:00
    assert.equal(nextAskSlot(new Date('2026-07-06T12:00:00Z')), '2026-07-06T13:00:00.000Z');   // summer time
  });
  test('hourly mention roundup: 10 minutes after the first, never twice in an hour', () => {
    const now = new Date('2026-12-21T15:00:00Z');
    assert.equal(hourlyDue('2026-12-21T15:05:00Z', null, now), false);
    assert.equal(hourlyDue('2026-12-21T14:59:00Z', null, now), true);
    assert.equal(hourlyDue('2026-12-21T14:59:00Z', '2026-12-21T14:30:00Z', now), false);
    assert.equal(hourlyDue('2026-12-21T14:59:00Z', '2026-12-21T13:59:00Z', now), true);
  });
});

// ------------------------------------------------------------------ through the Worker (staging: the Outbox)
/** The next Monday after now, at 14:30 UTC (9:30 or 10:30 in New York): a working hour. */
function nextMonday(weeksAhead = 1) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7) + 7 * (weeksAhead - 1));
  d.setUTCHours(14, 30, 0, 0);
  return d;
}

describe('the email rule in the ad library (staging Outbox)', () => {
  const KEY = 'stgkey_email-unit-test-key-0123456789abcdefghij';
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
    await new Promise((r) => setTimeout(r, 300)); // sending runs after the response (waitUntil)
    return (await as(VIEWER, 'GET', '/__staging/outbox.json')).body.items.filter((m) => m.channel === 'email');
  };
  const to = (list, email, kind) => list.filter((m) => m.text.startsWith('To: ' + email + '\n') && (!kind || m.kind === kind));
  const clearOutbox = () => { s.sql.exec('DELETE FROM staging_outbox'); s.sql.exec('DELETE FROM email_log'); };
  const run = (at) => s.call(null, 'POST', '/__staging/email-run', at ? { at: at.toISOString() } : {}, ci);
  const bell = (email, kind) => s.sql.prepare('SELECT * FROM notifications WHERE email = ? AND kind = ?').all(email, kind);

  test('Email settings: defaults (asks right away, mentions right away, everything else off); asks can’t be off', async () => {
    const r = await as(VIEWER, 'GET', '/api/me/email');
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.asks, r.body.mentions, r.body.other, r.body.roundup_hour, r.body.roundup_day, r.body.workdays_only], ['now', 'now', 'off', 9, 1, true]);
    assert.match(r.body.locked.asks, /can’t be switched off/);
    assert.deepEqual(r.body.choices.mentions.map((c) => c.value), ['now', 'hourly', 'daily', 'weekly', 'off']);
    assert.equal((await as(VIEWER, 'PUT', '/api/me/email', { asks: 'off' })).status, 400);
    assert.equal((await as(VIEWER, 'PUT', '/api/me/email', { mentions: 'sometimes' })).status, 400);
    assert.equal((await as(VIEWER, 'PUT', '/api/me/email', { other: 'hourly' })).status, 400);
    assert.equal((await as(VIEWER, 'PUT', '/api/me/email', { roundup_hour: 7 })).status, 400);
    assert.equal((await as(VIEWER, 'PUT', '/api/me/email', { roundup_hour: 19 })).status, 400);
    assert.equal((await as(VIEWER, 'PUT', '/api/me/email', { roundup_day: 7 })).status, 400);
    assert.equal((await as(VIEWER, 'PUT', '/api/me/email', { workdays_only: 'yes' })).status, 400);
    // CSRF like every change.
    assert.equal((await s.call(null, 'PUT', '/api/me/email', { mentions: 'off' }, { cookie: cookies[VIEWER], origin: 'https://evil.example' })).status, 403);
    // /me is the profile page.
    assert.match((await as(VIEWER, 'GET', '/me')).body, /data-view="me"/);
  });

  test('two quick changes don’t overwrite each other (each saves only what changed)', async () => {
    await Promise.all([as(EDITOR2, 'PUT', '/api/me/email', { roundup_day: 3 }), as(EDITOR2, 'PUT', '/api/me/email', { mentions: 'hourly' }),
      as(EDITOR2, 'PUT', '/api/me/email', { other: 'weekly' })]);
    const r = (await as(EDITOR2, 'GET', '/api/me/email')).body;
    assert.deepEqual([r.roundup_day, r.mentions, r.other], [3, 'hourly', 'weekly']);
    await as(EDITOR2, 'PUT', '/api/me/email', { roundup_day: 1, mentions: 'now', other: 'off' });
  });

  test('settings saved before the choices existed map over (mentions off, daily summary at 15:00)', async () => {
    s.sql.prepare('INSERT OR REPLACE INTO email_prefs (email, mentions, summary_hour) VALUES (?, 0, 15)').run(VIEWER);
    const r = (await as(VIEWER, 'GET', '/api/me/email')).body;
    assert.deepEqual([r.mentions, r.other, r.roundup_hour], ['off', 'daily', 15]);
    s.sql.prepare('DELETE FROM email_prefs WHERE email = ?').run(VIEWER);
  });

  test('asks: right away, even with mentions and summary off; never to the person who acted', async () => {
    clearOutbox();
    assert.equal((await as(EDITOR2, 'PUT', '/api/me/email', { mentions: 'off' })).status, 200);
    assert.equal((await as(EDITOR, 'POST', '/api/sets/camp/rerendered', { kind: 'upload', count: 2 })).status, 200); // no reviewer: every editor
    const out = await emails();
    assert.equal(to(out, EDITOR2, 'review_needed').length, 1);
    assert.equal(to(out, EDITOR, 'review_needed').length, 0, 'not about your own upload');
    const m = to(out, EDITOR2, 'review_needed')[0];
    assert.match(m.text, /You’re getting this because you’re an editor and Camp has no other reviewer/);
    assert.match(m.text, /Email settings: https:\/\/staging-ads\.overyondrdev\.com\/me/);
    assert.match(m.text, /Reply-To: eddie\.editor@overyondr\.com/);
    // Asks: List-Unsubscribe opens the settings, no one-click.
    assert.match(m.text, /List-Unsubscribe: <https:\/\/staging-ads\.overyondrdev\.com\/me>/);
    assert.doesNotMatch(m.text, /List-Unsubscribe-Post/);
    await as(EDITOR2, 'PUT', '/api/me/email', { mentions: 'now' });
  });

  test('asks are never held back by the hourly limit: a second upload to the same campaign is emailed too', async () => {
    clearOutbox();
    s.sql.exec('DELETE FROM notifications');
    await as(EDITOR, 'POST', '/api/sets/camp/rerendered', { kind: 'upload', count: 1 });
    await as(EDITOR, 'POST', '/api/sets/camp/rerendered', { kind: 'upload', count: 1 });
    assert.equal(to(await emails(), EDITOR2, 'review_needed').length, 2);
    assert.equal(bell(EDITOR2, 'review_needed').length, 2);
  });

  test('one email per item per person per hour (mentions): a second mention on the same ad waits for the bell/summary', async () => {
    clearOutbox();
    s.sql.exec('DELETE FROM email_queue');
    s.sql.exec("UPDATE ads SET status = 'approved' WHERE id = 'camp-ok'");
    const later = () => new Date(Date.now() + 11 * 60_000);
    await as(EDITOR, 'POST', '/api/ads/camp-ok/comments', { body: '@ada.admin first' });
    assert.equal((await run(later())).body.mentions.emailed, 1);
    await as(EDITOR, 'POST', '/api/ads/camp-ok/comments', { body: '@ada.admin second' });
    const r = await run(later());
    assert.equal(r.body.mentions.emailed, 0);
    assert.equal(r.body.mentions.toSummary, 1);
    assert.equal(to(await emails(), ADMIN, 'mention').length, 1);
    // An ask about the same campaign still goes right away in that hour.
    await as(EDITOR, 'POST', '/api/sets/camp/rerendered', { kind: 'upload', count: 1 });
    assert.equal(to(await emails(), ADMIN, 'review_needed').length, 1);
  });

  test('approved: bell only; changes requested: an email to the author', async () => {
    clearOutbox();
    s.sql.exec("UPDATE ads SET status = 'in_review' WHERE id IN ('camp-review', 'camp-changes')");
    await as(EDITOR2, 'PATCH', '/api/ads/camp-review', { status: 'approved' });
    await as(EDITOR2, 'PATCH', '/api/ads/camp-changes', { status: 'needs_changes' });
    const out = to(await emails(), EDITOR);
    assert.equal(out.filter((m) => m.kind === 'approved').length, 0);
    assert.ok(bell(EDITOR, 'approved').length >= 1);
    assert.equal(out.filter((m) => m.kind === 'changes_requested').length, 1);
    assert.match(out.find((m) => m.kind === 'changes_requested').text, /You’re getting this because you uploaded or last edited this ad and Erin asked for changes/);
  });

  test('mentions: bell now, email after 10 minutes, with one-click unsubscribe headers', async () => {
    clearOutbox();
    s.sql.exec('DELETE FROM email_queue');
    // camp-review is approved now: anyone can see it, so a viewer can be mentioned.
    const r = await as(EDITOR, 'POST', '/api/ads/camp-review/comments', { body: '@vic.viewer what do you think? @eddie.editor (me) @nobody.here' });
    assert.equal(r.status, 200);
    assert.equal(bell(VIEWER, 'mention').length, 1);
    assert.equal(bell(EDITOR, 'mention').length, 0, 'not about your own comment');
    assert.equal(s.sql.prepare("SELECT COUNT(*) AS n FROM email_queue WHERE to_email = ?").get('nobody.here@overyondr.com').n, 0);
    assert.equal((await run()).body.mentions.emailed, 0);   // not yet: 10 minutes
    assert.equal(to(await emails(), VIEWER, 'mention').length, 0);
    const later = new Date(Date.now() + 11 * 60_000);
    assert.equal((await run(later)).body.mentions.emailed, 1);
    const m = to(await emails(), VIEWER, 'mention');
    assert.equal(m.length, 1);
    assert.match(m[0].text, /Subject: Eddie mentioned you: Ad camp-review/);
    assert.match(m[0].text, /You’re getting this because Eddie mentioned you in a comment/);
    assert.match(m[0].text, /List-Unsubscribe: <https:\/\/staging-ads\.overyondrdev\.com\/email\/unsubscribe\?t=[\w-]+\.[\w-]+>/);
    assert.match(m[0].text, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
    assert.equal((await run(later)).body.mentions.emailed, 0, 'never twice');
  });

  test('mentions: only people who can see the ad (viewers: approved ads only)', async () => {
    s.sql.exec('DELETE FROM email_queue');
    s.sql.exec('DELETE FROM notifications');
    await as(EDITOR, 'POST', '/api/ads/camp-by-erin/comments', { body: '@vic.viewer @ada.admin see this' }); // in review
    assert.equal(bell(VIEWER, 'mention').length, 0);
    assert.equal(bell(ADMIN, 'mention').length, 1);
  });

  test('three or more pending mentions become one email', async () => {
    clearOutbox();
    s.sql.exec('DELETE FROM email_queue');
    for (const n of [1, 2, 3]) await as(EDITOR, 'POST', '/api/ads/camp-review/comments', { body: `@ada.admin note ${n}` });
    const r = await run(new Date(Date.now() + 11 * 60_000));
    assert.equal(r.body.mentions.bundled, 1);
    const m = to(await emails(), ADMIN, 'mention');
    assert.equal(m.length, 1);
    assert.match(m[0].text, /Subject: You were mentioned 3 times in the ad library/);
  });

  test('at most 10 mention emails a day; the rest wait for the bell and the summary', async () => {
    clearOutbox();
    s.sql.exec('DELETE FROM email_queue');
    const ts = new Date().toISOString();
    for (let i = 0; i < 10; i++) s.sql.prepare("INSERT INTO email_log (created_at, kind, to_email, subject, status) VALUES (?, 'mention', ?, 'x', 'outbox')").run(ts, EDITOR2);
    await as(EDITOR, 'POST', '/api/ads/camp-review/comments', { body: '@erin.editor one more' });
    const r = await run(new Date(Date.now() + 11 * 60_000));
    assert.equal(r.body.mentions.emailed, 0);
    assert.equal(r.body.mentions.toSummary, 1);
    assert.equal(to(await emails(), EDITOR2, 'mention').length, 0);
    assert.ok(bell(EDITOR2, 'mention').length >= 1);
  });

  test('mentions off: the bell only, no email queued', async () => {
    s.sql.exec('DELETE FROM email_queue');
    await as(ADMIN, 'PUT', '/api/me/email', { mentions: 'off' });
    await as(EDITOR, 'POST', '/api/ads/camp-review/comments', { body: '@ada.admin quiet please' });
    assert.equal(s.sql.prepare('SELECT COUNT(*) AS n FROM email_queue').get().n, 0);
    await as(ADMIN, 'PUT', '/api/me/email', { mentions: 'now' });
  });

  test('one-click unsubscribe: a good signature turns that kind off; a bad one changes nothing; GET opens settings', async () => {
    const m = to(await (async () => { clearOutbox(); s.sql.exec('DELETE FROM email_queue');
      await as(EDITOR, 'POST', '/api/ads/camp-review/comments', { body: '@vic.viewer again' });
      await run(new Date(Date.now() + 11 * 60_000)); return emails(); })(), VIEWER, 'mention')[0];
    const url = new URL(/List-Unsubscribe: <([^>]+)>/.exec(m.text)[1]);
    const token = url.searchParams.get('t');
    const path = url.pathname + url.search;
    // No session needed (the mail app posts it); a tampered token or another person's is refused.
    const [p1, sig] = token.split('.');
    const other = Buffer.from(`${ADMIN}|mention`).toString('base64url');
    assert.equal((await s.call(null, 'POST', `/email/unsubscribe?t=${other}.${sig}`, null, { 'x-yondr-ads': null, origin: null })).status, 400);
    assert.equal((await s.call(null, 'POST', `/email/unsubscribe?t=${p1}.${sig.slice(0, -2)}xx`, null, { 'x-yondr-ads': null, origin: null })).status, 400);
    assert.equal((await as(ADMIN, 'GET', '/api/me/email')).body.mentions, 'now');
    const get = await s.call(null, 'GET', path);
    assert.equal(get.status, 302);
    assert.equal(get.headers.get('location'), '/me');
    assert.equal((await as(VIEWER, 'GET', '/api/me/email')).body.mentions, 'now', 'GET changes nothing');
    const post = await s.call(null, 'POST', path, null, { 'x-yondr-ads': null, origin: null, 'content-type': 'application/x-www-form-urlencoded' });
    assert.equal(post.status, 200);
    assert.match(post.body, /won’t get mention emails/);
    assert.equal((await as(VIEWER, 'GET', '/api/me/email')).body.mentions, 'off');
    await as(VIEWER, 'PUT', '/api/me/email', { mentions: 'now' });
  });

  test('everything else: off by default; a daily roundup at the chosen hour on a working day; never empty; once a day', async () => {
    clearOutbox();
    const mon = nextMonday();
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' }).format(mon));
    assert.equal((await run(mon)).body.roundups.other, 0);   // nobody chose one
    s.sql.exec('DELETE FROM notifications');
    s.sql.prepare("INSERT INTO notifications (email, kind, actor, text, created_at) VALUES (?, 'approved', ?, 'Erin approved Ad camp-ok.', ?)").run(EDITOR, EDITOR2, new Date(mon.getTime() - 3600_000).toISOString());
    s.sql.prepare("INSERT INTO notifications (email, kind, actor, text, created_at) VALUES (?, 'review_needed', ?, 'An ask is not an update.', ?)").run(EDITOR, EDITOR2, new Date(mon.getTime() - 3600_000).toISOString());
    assert.equal((await as(EDITOR, 'PUT', '/api/me/email', { other: 'daily', roundup_hour: hour })).body.other, 'daily');
    assert.equal((await as(VIEWER, 'PUT', '/api/me/email', { other: 'daily', roundup_hour: hour })).status, 200);   // nothing new for Vic
    const r = await run(mon);
    assert.equal(r.body.roundups.other, 1);
    assert.ok(r.body.roundups.empty >= 1);
    const m = to(await emails(), EDITOR, 'summary');
    assert.equal(m.length, 1);
    assert.match(m[0].text, /Subject: Your ad library day: 1 update/);
    assert.match(m[0].text, /Erin approved Ad camp-ok/);
    assert.doesNotMatch(m[0].text, /An ask is not an update/);
    assert.match(m[0].text, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
    assert.equal(to(await emails(), VIEWER, 'summary').length, 0, 'empty roundups are never sent');
    assert.equal((await run(new Date(mon.getTime() + 20 * 60_000))).body.roundups.other, 0, 'once a day');
    const sat = new Date(mon.getTime() + 5 * 86_400_000);
    assert.equal((await run(sat)).body.working, false);
    assert.equal((await run(sat)).body.roundups.other, 0, 'working days only (default)');
    await as(EDITOR, 'PUT', '/api/me/email', { other: 'off' });
    await as(VIEWER, 'PUT', '/api/me/email', { other: 'off' });
  });

  test('everything else weekly: on the chosen day and hour only', async () => {
    clearOutbox();
    const mon = nextMonday(3);
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' }).format(mon));
    s.sql.prepare("INSERT INTO notifications (email, kind, actor, text, created_at) VALUES (?, 'role', ?, 'Ada made you an editor.', ?)").run(EDITOR2, ADMIN, new Date(mon.getTime() - 86_400_000).toISOString());
    await as(EDITOR2, 'PUT', '/api/me/email', { other: 'weekly', roundup_day: 2, roundup_hour: hour });   // Tuesday
    assert.equal((await run(mon)).body.roundups.other, 0);
    assert.equal((await run(new Date(mon.getTime() + 86_400_000))).body.roundups.other, 1);
    assert.match(to(await emails(), EDITOR2, 'summary')[0].text, /Subject: Your ad library week/);
    await as(EDITOR2, 'PUT', '/api/me/email', { other: 'off', roundup_day: 1, roundup_hour: 9 });
  });

  test('mentions: hourly roundup (one email an hour) and daily roundup (at the roundup time)', async () => {
    clearOutbox();
    s.sql.exec('DELETE FROM email_queue');
    await as(ADMIN, 'PUT', '/api/me/email', { mentions: 'hourly' });
    await as(EDITOR, 'POST', '/api/ads/camp-review/comments', { body: '@ada.admin one' });
    await as(EDITOR, 'POST', '/api/ads/camp-ok/comments', { body: '@ada.admin two' });
    const t = Date.now();
    assert.equal((await run(new Date(t + 11 * 60_000))).body.mentions.hourly, 1);
    assert.equal(to(await emails(), ADMIN, 'mention').length, 1);
    await as(EDITOR, 'POST', '/api/ads/camp-review/comments', { body: '@ada.admin three' });
    assert.equal((await run(new Date(t + 30 * 60_000))).body.mentions.hourly, 0, 'not twice in an hour');
    assert.equal((await run(new Date(t + 75 * 60_000))).body.mentions.hourly, 1);
    // Daily: nothing until the roundup time, then one email listing them.
    clearOutbox();
    const mon = nextMonday();
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' }).format(mon));
    await as(ADMIN, 'PUT', '/api/me/email', { mentions: 'daily', roundup_hour: hour });
    await as(EDITOR, 'POST', '/api/ads/camp-review/comments', { body: '@ada.admin four' });
    await as(EDITOR, 'POST', '/api/ads/camp-ok/comments', { body: '@ada.admin five' });
    assert.equal((await run(new Date(Date.now() + 11 * 60_000))).body.mentions.emailed, 0);
    assert.equal(to(await emails(), ADMIN, 'mention').length, 0);
    assert.equal((await run(mon)).body.roundups.mentions, 1);
    const m = to(await emails(), ADMIN, 'mention');
    assert.equal(m.length, 1);
    assert.match(m[0].text, /Subject: Your mentions: 2 mentions/);
    await as(ADMIN, 'PUT', '/api/me/email', { mentions: 'now', roundup_hour: 9 });
  });

  test('asks twice a day: held for the next 9:00 / 14:00 slot, then one email; others still right away', async () => {
    clearOutbox();
    s.sql.exec('DELETE FROM email_queue');
    await as(EDITOR, 'PATCH', '/api/sets/camp', { reviewer_email: '' });
    await as(ADMIN, 'PUT', '/api/me/email', { asks: 'twice' });
    await as(EDITOR, 'POST', '/api/sets/camp/rerendered', { kind: 'upload', count: 1 });
    await as(EDITOR, 'POST', '/api/sets/camp/rerendered', { kind: 'upload', count: 2 });
    let out = await emails();
    assert.equal(to(out, ADMIN, 'review_needed').length, 0, 'held');
    assert.equal(to(out, EDITOR2, 'review_needed').length, 2, 'others right away');
    const held = s.sql.prepare("SELECT due_at FROM email_queue WHERE kind = 'ask' AND to_email = ? AND done_at IS NULL").all(ADMIN);
    assert.equal(held.length, 2);
    const slot = new Date(held[0].due_at);
    assert.ok([9, 14].includes(Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' }).format(slot))));
    assert.equal((await run(new Date(slot.getTime() - 60_000))).body.asks.sent, 0);
    assert.equal((await run(slot)).body.asks.sent, 1);
    out = await emails();
    const m = to(out, ADMIN, 'asks_digest');
    assert.equal(m.length, 1);
    assert.match(m[0].text, /Subject: 2 things need you in the ad library/);
    assert.match(m[0].text, /twice a day/);
    assert.match(m[0].text, /List-Unsubscribe: <https:\/\/staging-ads\.overyondrdev\.com\/me>/);
    assert.equal((await run(slot)).body.asks.sent, 0, 'never twice');
    await as(ADMIN, 'PUT', '/api/me/email', { asks: 'now' });
  });

  test('reminders: after 2 and 5 working days, never a third; then overdue and one bell note to the author', async () => {
    clearOutbox();
    s.sql.exec('DELETE FROM review_reminders');
    s.sql.exec('DELETE FROM notifications');
    s.sql.exec("UPDATE ads SET status = 'approved' WHERE status = 'in_review'");
    const mon = nextMonday(2);
    const asked = new Date(mon.getTime() - 7 * 86_400_000).toISOString();   // the Monday before
    await as(EDITOR, 'PATCH', '/api/sets/camp', { reviewer_email: EDITOR2 });
    s.sql.prepare("UPDATE ads SET status = 'in_review', updated_at = ? WHERE id = 'camp-review'").run(asked);
    const rem = async (at) => (await s.call(null, 'POST', '/__staging/reminders', { at: at.toISOString() }, ci)).body;
    assert.equal((await rem(new Date(Date.parse(asked) + 86_400_000))).reminded, 0);       // Tuesday: 1 working day
    assert.equal((await rem(new Date(Date.parse(asked) + 2 * 86_400_000))).reminded, 1);   // Wednesday: the first
    assert.equal((await rem(new Date(Date.parse(asked) + 3 * 86_400_000))).reminded, 0);   // the same ask never twice
    const fifth = await rem(mon);                                                           // next Monday: 5 working days
    assert.equal(fifth.reminded, 1);
    assert.equal(fifth.overdue, 1);
    assert.equal((await rem(new Date(mon.getTime() + 3 * 86_400_000))).reminded, 0);       // never a third
    const mails = to(await emails(), EDITOR2, 'review_reminder');
    assert.equal(mails.length, 2);
    assert.match(mails[0].text, /This is the last reminder/);   // newest first
    assert.equal(bell(EDITOR, 'review_overdue').length, 1, 'the author hears once');
    // The review queue marks an ad overdue once it has waited 5 working days (real time here).
    s.sql.prepare("UPDATE ads SET updated_at = ? WHERE id = 'camp-review'").run(new Date(Date.now() - 10 * 86_400_000).toISOString());
    assert.equal((await as(EDITOR2, 'GET', '/api/review')).body.ads.find((a) => a.id === 'camp-review').overdue, true);
    // Outside working hours the scheduled run sends no reminders.
    const night = new Date(mon.getTime() + 10 * 3600_000);   // 00:30 UTC = evening in New York
    assert.equal((await run(night)).body.working, false);
  });
});
