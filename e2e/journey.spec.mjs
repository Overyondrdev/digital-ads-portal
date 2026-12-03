// The main journeys, through the real UI, one person at a time:
// viewer browses (approved ads only) and downloads → editor uploads an ad and edits one ad's text (the browser
// re-renders it) → another editor reviews them in the queue → with "a different person must approve" on, the editor
// can't approve their own ad → delete keeps everything and an admin restores it → admin gives someone a role.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { CAMPAIGN, P, campaign, pageAs, W } from './helpers.mjs';

test.describe.configure({ mode: 'serial' });

const AD = `${CAMPAIGN}-h1-pouch-300x250`; // approved in the sample data; Eddie edits its own text below
let uploadedId = '';

test('viewer browses approved ads only and downloads one', async ({ browser }) => {
  const page = await pageAs(browser, P.viewer);
  await page.goto(`/c/${CAMPAIGN}/ads`);
  const cards = page.locator('article.card');
  await expect(cards.first()).toBeVisible();
  const { ads } = await campaign(page);
  expect(ads.length).toBe(3);
  expect(ads.every((a) => a.status === 'approved')).toBeTruthy();
  await expect(cards).toHaveCount(3);
  await expect(page.locator(`article.card[data-id="${CAMPAIGN}-h1-pouch-320x50"]`)).toHaveCount(0); // in review

  await page.locator(`article.card[data-id="${AD}"]`).getByRole('button', { name: 'Details' }).click();
  const dlg = page.locator('[data-detail]');
  await expect(dlg).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), dlg.getByRole('button', { name: /Download JPEG/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.jpg$/);
  await page.context().close();
});

test('editor uploads an ad; it starts in review and viewers can’t see it', async ({ browser }) => {
  const page = await pageAs(browser, P.editor);
  await page.goto(`/c/${CAMPAIGN}/ads`);
  await page.locator('[data-upload]').click();
  await page.locator('#up-files').setInputFiles({
    name: 'e2e-upload-300x250.jpg',
    mimeType: 'image/jpeg',
    buffer: readFileSync(new URL('../seed/still/harvard-study-2026-h4-pouch-300x250.jpg', import.meta.url)),
  });
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(page.getByText(/Uploaded 1 ad/)).toBeVisible();
  const up = (await campaign(page)).ads.find((a) => (a.meta.originalName || '') === 'e2e-upload-300x250.jpg');
  expect(up?.status).toBe('in_review');
  expect(up?.uploaded_by).toBe(P.editor);
  uploadedId = up.id;
  await page.context().close();

  const viewer = await pageAs(browser, P.viewer);
  expect((await campaign(viewer)).ads.some((a) => a.id === uploadedId)).toBeFalsy();
  expect((await viewer.context().request.get('/files/' + up.r2_key)).status()).toBe(404);
  await viewer.context().close();
});

test('editor edits one ad’s text; the browser re-renders it and it goes back to review', async ({ browser }) => {
  const page = await pageAs(browser, P.editor);
  await page.goto(`/c/${CAMPAIGN}/ads#ad=${AD}/edit`);
  const dlg = page.locator('[data-detail]');
  await expect(dlg.getByRole('heading', { name: /^Editing/ })).toBeVisible();
  await dlg.getByRole('radio', { name: /Only this ad/ }).click();
  await dlg.getByLabel('Headline', { exact: true }).fill('Phone-free staging test');
  await dlg.getByRole('button', { name: 'Save', exact: true }).click();
  // Re-rendering runs in this tab; poll the API until the new file is saved.
  await expect.poll(async () => {
    const a = (await campaign(page)).ads.find((x) => x.id === AD);
    return [a.status, a.meta.overrides?.headline, a.meta.rerenderedBy].join('|');
  }, { timeout: 90_000 }).toBe(`in_review|Phone-free staging test|${P.editor}`);
  await page.context().close();
});

test('another editor reviews the queue and approves everything', async ({ browser }) => {
  const page = await pageAs(browser, P.editor2);
  await page.goto(`/c/${CAMPAIGN}/ads`);
  await page.getByRole('button', { name: /^Review \(\d+\)$/ }).click();
  const sheet = page.locator('[data-form]');
  for (let i = 0; i < 12 && !(await sheet.getByRole('heading', { name: 'All done' }).isVisible()); i++) {
    await sheet.getByRole('button', { name: /Approve/ }).click();
    await page.waitForTimeout(400);
  }
  await expect(sheet.getByRole('heading', { name: 'All done' })).toBeVisible();
  const ads = (await campaign(page)).ads;
  expect(ads.filter((a) => a.status === 'in_review')).toEqual([]);
  expect(ads.find((a) => a.id === uploadedId).status).toBe('approved');
  await sheet.locator('.empty').getByRole('button', { name: 'Close' }).click();
  await page.context().close();

  const viewer = await pageAs(browser, P.viewer);
  expect((await campaign(viewer)).ads.some((a) => a.id === uploadedId)).toBeTruthy();
  await viewer.context().close();
});

test('with “a different person must approve” on, editors can’t approve their own ads', async ({ browser }) => {
  const admin = await pageAs(browser, P.admin);
  await admin.goto('/people');
  const box = admin.getByLabel('A different person must approve each ad');
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(admin.getByText(/A different person must approve each ad: on/)).toBeVisible();

  // Eddie asks for changes on his upload (allowed), then can't approve it: the queue's Approve is disabled, the API says 403.
  const eddie = await pageAs(browser, P.editor);
  const r = eddie.context().request;
  expect((await r.patch('/api/ads/' + uploadedId, { headers: W, data: { status: 'in_review' } })).status()).toBe(200);
  await eddie.goto(`/c/${CAMPAIGN}/ads`);
  await eddie.getByRole('button', { name: /^Review \(1\)$/ }).click();
  await expect(eddie.locator('[data-form]').getByRole('button', { name: /Approve/ })).toBeDisabled();
  await expect(eddie.getByText('You uploaded or last edited this ad, so another editor needs to approve it.')).toBeVisible();
  expect((await r.patch('/api/ads/' + uploadedId, { headers: W, data: { status: 'approved' } })).status()).toBe(403);
  await eddie.context().close();

  const erin = await pageAs(browser, P.editor2);
  expect((await erin.context().request.patch('/api/ads/' + uploadedId, { headers: W, data: { status: 'approved' } })).status()).toBe(200);
  await erin.context().close();

  await admin.reload();
  await admin.getByLabel('A different person must approve each ad').uncheck();
  await expect(admin.getByText(/A different person must approve each ad: off/)).toBeVisible();
  await admin.context().close();
});

test('deleting an ad hides it but keeps it; an admin restores it', async ({ browser }) => {
  const eddie = await pageAs(browser, P.editor);
  await eddie.goto(`/c/${CAMPAIGN}/ads#ad=${uploadedId}`);
  await eddie.locator('[data-detail]').getByRole('button', { name: 'Delete ad' }).click();
  await expect(eddie.getByText(/Ad deleted\. An admin can restore it\./)).toBeVisible();
  expect((await campaign(eddie)).ads.some((a) => a.id === uploadedId)).toBeFalsy();
  await eddie.context().close();

  const admin = await pageAs(browser, P.admin);
  await admin.goto('/people');
  const panel = admin.locator('[data-deleted]');
  await expect(panel.getByText(/^Ad: /)).toBeVisible();
  await panel.getByRole('button', { name: /^Restore / }).first().click();
  await expect(admin.getByText(/^Restored “/)).toBeVisible();
  await expect(panel.getByText('Nothing has been deleted.')).toBeVisible();
  expect((await campaign(admin)).ads.some((a) => a.id === uploadedId)).toBeTruthy();
  await admin.context().close();
});

test('admin gives someone a role on the People page', async ({ browser }) => {
  const admin = await pageAs(browser, P.admin);
  await admin.goto('/people');
  await expect(admin.getByRole('heading', { name: 'People & permissions' })).toBeVisible();
  await admin.getByLabel('Role for ' + P.viewer).selectOption('editor');
  await expect(admin.getByText(/is now editor/)).toBeVisible();
  const vic = await pageAs(browser, P.viewer);
  expect((await (await vic.context().request.get('/api/me')).json()).role).toBe('editor');
  // Back to viewer, so the permission checks start from the sample roles.
  await admin.getByLabel('Role for ' + P.viewer).selectOption('viewer');
  await expect(admin.getByText(/is now viewer/)).toBeVisible();
  expect((await (await vic.context().request.get('/api/me')).json()).role).toBe('viewer');
  await vic.context().close();
  await admin.context().close();
});
