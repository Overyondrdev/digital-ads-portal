// The platform's email rule in the real UI (handbook 06 "Emails to people"): everyone's Email settings panel (asks
// locked on, mentions, daily summary), opened from the sidebar and from an email's ?settings=email link, and an
// @mention that is emailed after 10 minutes with a one-click unsubscribe (staging keeps every email in the Outbox).
import { expect, test } from '@playwright/test';
import { KEY, P, api, campaign, outbox, pageAs, W } from './helpers.mjs';

test.describe.configure({ mode: 'serial' });

test('Email settings: asks locked on, mentions and the daily summary saved per person', async ({ browser }) => {
  const vic = await pageAs(browser, P.viewer);
  await vic.goto('/');
  await vic.locator('.y-sb [data-y-id="email"]').click();
  const panel = vic.locator('[data-email-settings]');
  await expect(panel.getByLabel('Asked to act (always on)')).toBeChecked();
  await expect(panel.getByLabel('Asked to act (always on)')).toBeDisabled();
  await expect(panel.getByLabel('Mentions')).toBeChecked();
  await expect(panel.getByLabel('Daily summary')).toHaveValue('');
  await panel.getByLabel('Mentions').uncheck();
  await expect(vic.getByText('Mention emails off')).toBeVisible();
  await panel.getByLabel('Daily summary').selectOption('9');
  await expect(vic.getByText('Daily summary at 9:00')).toBeVisible();
  // The footer link of every email opens the same panel.
  await vic.goto('/?settings=email');
  await expect(panel.getByLabel('Mentions')).not.toBeChecked();
  await expect(panel.getByLabel('Daily summary')).toHaveValue('9');
  await expect(vic).toHaveURL(/\/$/);
  // Back to the defaults for the next tests.
  const r = await vic.context().request.put('/api/me/email', { headers: W, data: { mentions: true, summary_hour: null } });
  expect(r.status()).toBe(200);
  expect((await vic.context().request.put('/api/me/email', { headers: W, data: { asks: false } })).status()).toBe(400);
  await vic.context().close();
});

test('Email settings fit a phone (375 px)', async ({ browser }) => {
  const vic = await pageAs(browser, P.viewer, { viewport: { width: 375, height: 800 } });
  await vic.goto('/?settings=email');
  await expect(vic.locator('[data-email-settings]').getByLabel('Mentions')).toBeVisible();
  expect(await vic.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await vic.context().close();
});

test('an @mention: the bell now, one email 10 minutes later, with one-click unsubscribe', async ({ browser }) => {
  const vic = await pageAs(browser, P.viewer);
  const ad = (await campaign(vic)).ads[0];   // viewers only see approved ads
  const eddie = await pageAs(browser, P.editor);
  const posted = await eddie.context().request.post(`/api/ads/${ad.id}/comments`, { headers: W, data: { type: 'question', body: `@${P.viewer.split('@')[0]} does this read well?` } });
  expect(posted.status()).toBe(200);
  await eddie.context().close();
  const bell = (await (await vic.context().request.get('/api/notifications')).json()).items;
  expect(bell.some((n) => n.kind === 'mention')).toBe(true);
  const mentionMails = async () => (await outbox(vic)).filter((m) => m.channel === 'email' && m.kind === 'mention' && m.text.startsWith(`To: ${P.viewer}\n`));
  const before = (await mentionMails()).length;
  const anon = await api();
  const run = (at) => anon.post('/__staging/email-run', { headers: { 'x-staging-key': KEY }, data: at ? { at } : {} });
  expect((await run()).status()).toBe(200);
  expect((await mentionMails()).length).toBe(before);                       // not before 10 minutes
  expect((await run(new Date(Date.now() + 11 * 60_000).toISOString())).status()).toBe(200);
  const mails = await mentionMails();
  expect(mails.length).toBe(before + 1);
  expect(mails[0].text).toMatch(/Subject: Eddie mentioned you:/);
  expect(mails[0].text).toMatch(/List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
  // The one-click link turns mention emails off for Vic, without a sign-in.
  const link = /List-Unsubscribe: <([^>]+)>/.exec(mails[0].text)[1];
  const off = await anon.post(new URL(link).pathname + new URL(link).search, { form: { 'List-Unsubscribe': 'One-Click' } });
  expect(off.status()).toBe(200);
  await anon.dispose();
  expect((await (await vic.context().request.get('/api/me/email')).json()).mentions).toBe(false);
  await vic.context().request.put('/api/me/email', { headers: W, data: { mentions: true } });
  await vic.context().close();
});
