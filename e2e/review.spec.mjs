// The review flow, through the real UI: a campaign reviewer (set on the campaign form) gets the review request by
// bell and email (staging keeps every email in the Outbox), reminders (at most two per ask), the "N ads waiting for review" banner
// on the Campaigns page and the review queue page (oldest first, needs changes, bulk approve), and the uploader hears
// "changes requested" by email (approved is bell only).
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { CAMPAIGN, KEY, P, api, campaign, outbox, pageAs, W } from './helpers.mjs';

test.describe.configure({ mode: 'serial' });
let uploadedId = '';
const emailsTo = (items, email, kind) => items.filter((m) => m.channel === 'email' && m.kind === kind && m.text.startsWith(`To: ${email}\n`));

test('an admin sets the campaign’s reviewer; an upload asks only them, in the bell and by email', async ({ browser }) => {
  const admin = await pageAs(browser, P.admin);
  await admin.goto(`/c/${CAMPAIGN}`);
  await admin.locator('[data-edit-campaign]').click();
  const form = admin.locator('[data-form]');
  await form.getByLabel('Reviewer (optional)').fill(P.editor2);
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(admin.getByText('Campaign saved')).toBeVisible();
  expect((await campaign(admin)).set.reviewer_email).toBe(P.editor2);
  await expect(admin.locator('.ov-about')).toContainText(P.editor2);
  // A viewer can't be the reviewer (they can't approve).
  const bad = await admin.context().request.patch(`/api/sets/${CAMPAIGN}`, { headers: W, data: { reviewer_email: P.viewer } });
  expect(bad.status()).toBe(400);

  // The bell before the upload (earlier journeys left review requests in it).
  const bell = async (page) => (await (await page.context().request.get('/api/notifications')).json()).items.filter((n) => n.kind === 'review_needed').length;
  const erin = await pageAs(browser, P.editor2);
  const erinMails = emailsTo(await outbox(admin), P.editor2, 'review_needed');
  const before = { admin: await bell(admin), erin: await bell(erin), mails: erinMails.length,
    recent: erinMails.some((m) => m.link.endsWith(`campaign=${CAMPAIGN}`) && Date.now() - Date.parse(m.created_at) < 3600_000),
    adminMails: emailsTo(await outbox(admin), P.admin, 'review_needed').length };

  const eddie = await pageAs(browser, P.editor);
  await eddie.goto(`/c/${CAMPAIGN}/ads`);
  await eddie.locator('[data-upload]').click();
  await eddie.locator('#up-files').setInputFiles({
    name: 'e2e-review-300x250.jpg', mimeType: 'image/jpeg',
    buffer: readFileSync(new URL('../seed/still/harvard-study-2026-h3-pouch-300x250.jpg', import.meta.url)),
  });
  await eddie.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(eddie.getByText(/Uploaded 1 ad/)).toBeVisible();
  uploadedId = (await campaign(eddie)).ads.find((a) => (a.meta.originalName || '') === 'e2e-review-300x250.jpg').id;
  await eddie.context().close();

  // The email rule: at most one email per item (this campaign's review requests) per person per hour. If an earlier
  // journey already emailed Erin about this campaign within the hour, this request stays in her bell.
  const held = before.recent;
  await expect.poll(async () => emailsTo(await outbox(admin), P.editor2, 'review_needed').length).toBe(before.mails + (held ? 0 : 1));
  const mail = emailsTo(await outbox(admin), P.editor2, 'review_needed')[0]; // newest first
  expect(mail.text).toMatch(/From: Yondr Ad Library \(staging\) <ads@overyondrdev\.com>/);
  expect(mail.text).toMatch(/Subject: (An ad needs|\d+ ads need) your review/);
  expect(mail.text).toMatch(/You’re getting this because/);
  expect(mail.link).toBe(`https://staging-ads.overyondrdev.com/review?campaign=${CAMPAIGN}`);
  expect(emailsTo(await outbox(admin), P.admin, 'review_needed').length).toBe(before.adminMails); // earlier journeys emailed every editor
  // The bell: Erin has the new request, Ada (admin, not the reviewer) doesn't.
  expect(await bell(admin)).toBe(before.admin);
  expect(await bell(erin)).toBe(before.erin + 1);
  await erin.context().close();
  await admin.context().close();
});

test('reminders: each reviewer once per ask, at most twice (2 and 5 working days)', async ({ browser }) => {
  const anon = await api();
  // Staging has no crons; this runs the same job at any hour. days: 2 pretends the sample ads have waited 2 working days.
  const r = await anon.post('/__staging/reminders', { headers: { 'x-staging-key': KEY }, data: { days: 2 } });
  expect(r.status()).toBe(200);
  expect((await r.json()).reminded).toBeGreaterThan(0);
  // The same ask is never reminded twice: the second comes only after 5 working days.
  const again = await anon.post('/__staging/reminders', { headers: { 'x-staging-key': KEY }, data: { days: 2 } });
  expect((await again.json()).reminded).toBe(0);
  await anon.dispose();
  const erin = await pageAs(browser, P.editor2);
  const mails = emailsTo(await outbox(erin), P.editor2, 'review_reminder');
  expect(mails.length).toBe(1);
  expect(mails[0].text).toMatch(/Subject: Reminder: review/);
  expect(mails[0].text).toContain('Back to School 2027 (staging)');
  expect(mails[0].text).toMatch(/You’re getting this because/);
  expect(mails[0].text).toMatch(/List-Unsubscribe: <https:\/\/staging-ads\.overyondrdev\.com\/\?settings=email>/);
  await erin.context().close();
});

test('the Campaigns page shows the backlog; the review queue lists it oldest first, sends one back and approves the rest', async ({ browser }) => {
  const erin = await pageAs(browser, P.editor2);
  const queue = (await (await erin.context().request.get('/api/review')).json()).ads;
  expect(queue.length).toBeGreaterThan(1);
  const times = queue.map((a) => a.updated_at);
  expect([...times].sort()).toEqual(times);

  await erin.goto('/');
  const banner = erin.locator('[data-review-banner]');
  await expect(banner).toContainText(`${queue.length} ads waiting for review`);
  await banner.click();
  await expect(erin).toHaveURL(/\/review$/);
  await expect(erin.getByRole('heading', { name: 'Review queue' })).toBeVisible();
  const rows = erin.locator('.rq-row');
  await expect(rows).toHaveCount(queue.length);
  expect(await rows.evaluateAll((els) => els.map((e) => e.dataset.id))).toEqual(queue.map((a) => a.id));

  // Send Eddie's upload back; then select everything left and approve it in one go.
  await erin.getByRole('button', { name: /^Needs changes: e2e.review/ }).click();
  await expect(erin.getByText('1 ad sent back for changes')).toBeVisible();
  await expect(rows).toHaveCount(queue.length - 1);
  await erin.getByLabel('Select all').check();
  await erin.locator('[data-rq-approve]').click();
  await expect(erin.getByText(`${queue.length - 1} ads approved`)).toBeVisible();
  await expect(erin.getByRole('heading', { name: 'Nothing is waiting for review' })).toBeVisible();
  expect((await (await erin.context().request.get('/api/review')).json()).ads).toEqual([]);
  await erin.context().close();

  // The uploader hears “needs changes” by email (approvals stay in the bell); viewers now receive the approved ads.
  const eddie = await pageAs(browser, P.editor);
  await expect.poll(async () => emailsTo(await outbox(eddie), P.editor, 'changes_requested').some((m) => /Subject: Changes requested: e2e.review/.test(m.text))).toBe(true);
  expect((await campaign(eddie)).ads.find((a) => a.id === uploadedId).status).toBe('needs_changes');
  await eddie.context().close();
  const viewer = await pageAs(browser, P.viewer);
  const ids = (await campaign(viewer)).ads.map((a) => a.id);
  for (const a of queue.filter((x) => x.set_id === CAMPAIGN && x.id !== uploadedId)) expect(ids).toContain(a.id);
  await viewer.context().close();
});

test('admins see whether email is set up; the reminder is no longer a setting', async ({ browser }) => {
  const admin = await pageAs(browser, P.admin);
  await admin.goto('/people');
  await expect(admin.locator('[data-settings] [data-email-status]')).toHaveText(/Staging: emails are kept in the Outbox/);
  await expect(admin.getByLabel('Send email from the ad library')).toBeChecked();
  await expect(admin.getByLabel(/Remind reviewers about ads waiting longer than/)).toHaveCount(0);
  await admin.context().close();
});
