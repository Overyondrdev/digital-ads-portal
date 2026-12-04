// Roles from Yondr Ops (src/ops-roles.ts) on staging: the requests Ops sends (the person's own session, the CSRF header,
// Origin https://ops.overyondrdev.com). Ops has no staging twin, so this plays Ops.
import { test, expect } from '@playwright/test';
import { P, api, pageAs } from './helpers.mjs';

const OPS = 'https://ops.overyondrdev.com';
const ops = (page, method, data) => page.context().request.fetch('/api/ops/roles', {
  method, headers: { origin: OPS, 'x-yondr-ads': '1', 'content-type': 'application/json' }, data: data === undefined ? undefined : JSON.stringify(data) });

test('signed out: 401', async () => {
  const ctx = await api();
  expect((await ctx.get('/api/ops/roles')).status()).toBe(401);
  await ctx.dispose();
});

test('an editor (not an admin) gets 403 through the Ops path', async ({ browser }) => {
  const eddie = await pageAs(browser, P.editor);
  expect((await ops(eddie, 'GET')).status()).toBe(403);
  expect((await ops(eddie, 'PUT', { email: P.viewer, role: 'editor' })).status()).toBe(403);
  await eddie.context().close();
});

test('an admin grants and removes a role, logged via Ops; can’t change their own', async ({ browser }) => {
  const ada = await pageAs(browser, P.admin);
  const list = await (await ops(ada, 'GET')).json();
  expect(list.roles.map((r) => r.id)).toEqual(['editor', 'admin']);
  const set = await ops(ada, 'PUT', { email: P.viewer, role: 'editor' });
  expect(set.status()).toBe(200);
  expect((await set.json()).people.find((p) => p.email === P.viewer).role).toBe('editor');
  const people = await (await ada.context().request.get('/api/users')).json();
  const entry = people.activity.find((a) => a.action === 'role_set' && a.target === P.viewer);
  expect(entry.detail.via).toBe('ops');
  expect((await ops(ada, 'PUT', { email: P.admin, role: 'editor' })).status()).toBe(403);
  const off = await ops(ada, 'PUT', { email: P.viewer, role: null });
  expect(off.status()).toBe(200);
  expect((await off.json()).people.some((p) => p.email === P.viewer)).toBe(false);
  await ada.context().close();
});
