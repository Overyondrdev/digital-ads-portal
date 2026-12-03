// Who can see and do what. The Worker enforces every rule; the UI only hides. Each check looks at the API (and the
// UI where there is one).
import { expect, test } from '@playwright/test';
import { CAMPAIGN, LIVE, P, api, campaign, pageAs } from './helpers.mjs';

const IN_REVIEW = `${CAMPAIGN}-h1-pouch-320x50`;

// The journey may have approved it: put it back in review first.
test.beforeAll(async ({ browser }) => {
  const ed = await pageAs(browser, P.editor2);
  expect((await ed.context().request.patch('/api/ads/' + IN_REVIEW, { data: { status: 'in_review' } })).status()).toBe(200);
  await ed.context().close();
});

test('viewers never receive ads that aren’t approved (lists, files, comments)', async ({ browser }) => {
  const page = await pageAs(browser, P.viewer);
  const r = page.context().request;
  const { ads } = await campaign(page);
  expect(ads.every((a) => a.status === 'approved')).toBeTruthy();
  const sets = await (await r.get('/api/sets')).json();
  for (const s of sets.sets) { expect(s.in_review).toBe(0); expect(s.needs_changes).toBe(0); }
  expect((await r.get(`/files/sets/${CAMPAIGN}/still/${IN_REVIEW}.jpg`)).status()).toBe(404);
  expect((await r.get(`/api/ads/${IN_REVIEW}/comments`)).status()).toBe(404);
  expect((await r.post(`/api/ads/${IN_REVIEW}/comments`, { data: { body: 'x' } })).status()).toBe(404);
  // An editor sees the same ad and its file.
  const ed = await pageAs(browser, P.editor);
  expect((await campaign(ed)).ads.some((a) => a.id === IN_REVIEW)).toBeTruthy();
  expect((await ed.context().request.get(`/files/sets/${CAMPAIGN}/still/${IN_REVIEW}.jpg`)).status()).toBe(200);
  await ed.context().close();
  await page.context().close();
});

test('viewers can’t change anything or open admin pages', async ({ browser }) => {
  const page = await pageAs(browser, P.viewer);
  const r = page.context().request;
  const ad = (await campaign(page)).ads[0].id;
  expect((await r.patch('/api/ads/' + ad, { data: { status: 'needs_changes' } })).status()).toBe(403);
  expect((await r.delete('/api/ads/' + ad)).status()).toBe(403);
  expect((await r.post('/api/sets', { data: { name: 'Nope' } })).status()).toBe(403);
  expect((await r.get('/api/users')).status()).toBe(403);
  expect((await r.put('/api/settings', { data: { separate_reviewer: true } })).status()).toBe(403);
  expect((await r.get('/api/archive')).status()).toBe(403);
  await page.goto('/people');
  await expect(page.getByText('Only admins can give people roles.')).toBeVisible();
  await page.goto(`/c/${CAMPAIGN}/ads`);
  await expect(page.locator('[data-upload]')).toHaveCount(0);
  await page.context().close();
});

test('editors can’t manage people, settings or deleted items, nor delete others’ ads', async ({ browser }) => {
  const page = await pageAs(browser, P.editor2);
  const r = page.context().request;
  expect((await r.get('/api/users')).status()).toBe(403);
  expect((await r.put('/api/settings', { data: { separate_reviewer: true } })).status()).toBe(403);
  expect((await r.get('/api/archive')).status()).toBe(403);
  expect((await r.post('/api/archive/restore', { data: { kind: 'ad', id: 'x' } })).status()).toBe(403);
  const eddies = (await campaign(page)).ads.find((a) => a.uploaded_by === P.editor);
  expect((await r.delete('/api/ads/' + eddies.id)).status()).toBe(403);
  await page.context().close();
});

test('signed out: pages go to the Yondr sign-in, the API and files answer 401, staging tools need a key', async () => {
  const anon = await api();
  const page = await anon.get('/', { maxRedirects: 0 });
  expect(page.status()).toBe(302);
  expect(page.headers().location).toMatch(/^https:\/\/auth\.overyondrdev\.com\/login\?return=/);
  expect((await anon.get('/api/me')).status()).toBe(401);
  expect((await anon.get(`/files/sets/${CAMPAIGN}/still/${IN_REVIEW}.jpg`)).status()).toBe(401);
  expect((await anon.post('/__staging/reset')).status()).toBe(403);
  expect((await anon.post('/__staging/fixture')).status()).toBe(403);
  expect((await anon.post('/__staging/test-login', { data: { as: P.admin } })).status()).toBe(403);
  await anon.dispose();
});

test('a staging test sign-in is refused by the live ad library', async ({ browser }) => {
  const context = (await pageAs(browser, P.admin)).context();
  const cookie = (await context.cookies()).find((c) => c.name === 'yondr_test_session');
  expect(cookie, 'test session cookie').toBeTruthy();
  const live = await api();
  for (const name of ['yondr_test_session', 'yondr_session']) {
    const res = await live.get(LIVE + '/api/me', { headers: { cookie: `${name}=${cookie.value}` } });
    expect(res.status(), `live ad library with the test token as ${name}`).toBe(401);
  }
  await live.dispose();
  await context.close();
});
