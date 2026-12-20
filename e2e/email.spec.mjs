// The platform's email rule in the real UI (handbook 06 "Emails to people", "Email settings: each person chooses"):
// everyone's Email settings on their profile page /me (three choices, roundup time), opened from the avatar and from
// an email's link, and an
// @mention that is emailed after 10 minutes with a one-click unsubscribe (staging keeps every email in the Outbox).
import { expect, test } from '@playwright/test';
import { KEY, P, api, campaign, outbox, pageAs, W } from './helpers.mjs';

test.describe.configure({ mode: 'serial' });

test('Email settings on your profile: three choices; roundup time only when a roundup is picked', async ({ browser }) => {
  const vic = await pageAs(browser, P.viewer);
  await vic.goto('/');
  await vic.locator('.y-sb .y-sb-me').click();   // the avatar opens your profile
  await expect(vic).toHaveURL(/\/me$/);
  const panel = vic.locator('[data-email-settings]');
  await expect(panel.getByLabel('Asked to act')).toHaveValue('now');
  await expect(panel.getByLabel('Mentioned')).toHaveValue('now');
  await expect(panel.getByLabel('Everything else')).toHaveValue('off');
  await expect(panel.locator('[data-roundup]')).toBeHidden();
  await expect(panel.getByLabel('Asked to act').locator('option')).toHaveText(['Email right away', 'Email twice a day']);   // never off
  await panel.getByLabel('Everything else').selectOption('weekly');
  await expect(vic.getByText('Email settings saved')).toBeVisible();
  await expect(panel.locator('[data-roundup]')).toBeVisible();
  await panel.getByLabel('Weekly on').selectOption('3');
  await panel.getByLabel('Mentioned').selectOption('hourly');
  await expect(panel.locator('[data-help="mentions"]')).toContainText('At most one email an hour');
  // The footer link of every email (and older ?settings=email links) opens the same page with the choices kept.
  await vic.goto('/?settings=email');
  await expect(vic).toHaveURL(/\/me$/);
  await expect(panel.getByLabel('Everything else')).toHaveValue('weekly');
  await expect(panel.getByLabel('Weekly on')).toHaveValue('3');
  await expect(panel.getByLabel('Mentioned')).toHaveValue('hourly');
  // Back to the defaults for the next tests.
  const r = await vic.context().request.put('/api/me/email', { headers: W, data: { asks: 'now', mentions: 'now', other: 'off', roundup_day: 1 } });
  expect(r.status()).toBe(200);
  expect((await vic.context().request.put('/api/me/email', { headers: W, data: { asks: 'off' } })).status()).toBe(400);
  await vic.context().close();
});

test('Email settings fit a phone (375 px) and work with the keyboard', async ({ browser }) => {
  const vic = await pageAs(browser, P.viewer, { viewport: { width: 375, height: 800 } });
  await vic.goto('/me');
  const mentioned = vic.locator('[data-email-settings]').getByLabel('Mentioned');
  await expect(mentioned).toBeVisible();
  expect(await vic.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await mentioned.focus();
  await expect(mentioned).toBeFocused();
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
  expect((await (await vic.context().request.get('/api/me/email')).json()).mentions).toBe('off');
  await vic.context().request.put('/api/me/email', { headers: W, data: { mentions: 'now' } });
  await vic.context().close();
});
