// Shared by the end-to-end tests. Test people come from src/test-people.js (fictional; staging only).
import { expect, request as pwRequest } from '@playwright/test';
import { TEST_PEOPLE } from '../src/test-people.js';

export const BASE = (process.env.STAGING_URL || 'https://staging-ads.overyondrdev.com').replace(/\/+$/, '');
// Never run against the live ad library: these tests empty the database they run against.
if (!/^https:\/\/staging-[\w-]+\.overyondrdev\.com$/.test(BASE)) throw new Error(`e2e: ${BASE} is not a staging host`);
export const KEY = process.env.STAGING_TEST_SESSION_KEY || '';
if (!KEY) throw new Error('e2e: set STAGING_TEST_SESSION_KEY (a staging CI key; README "Staging")');
export const LIVE = 'https://ads.overyondrdev.com';

export const P = Object.fromEntries(Object.entries(TEST_PEOPLE).map(([k, p]) => [k, p.email]));
export const CAMPAIGN = 'staging-back-to-school';
/** What the app sends with every change (CSRF protection: src/index.ts csrfOk). API calls made outside the page need it. */
export const W = { 'x-yondr-ads': '1', origin: BASE };
/** The staging Outbox (emails and Slack messages that staging kept instead of sending), newest first. */
export async function outbox(page) {
  const res = await page.context().request.get('/__staging/outbox.json');
  expect(res.status()).toBe(200);
  return (await res.json()).items;
}
const proxy = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {};
// E2E_CHROME=/path/to/chrome uses an installed Chrome instead of Playwright's download (e.g. in a Claude cloud session).
export const launch = process.env.E2E_CHROME ? { launchOptions: { executablePath: process.env.E2E_CHROME } } : {};

/** An API client outside any browser (setup, signed-out checks). */
export const api = () => pwRequest.newContext({ baseURL: BASE, ...proxy });

/** Sign a browser context in as a test person (sets the staging-only test session cookie). */
export async function signInAs(context, email) {
  await context.clearCookies();
  const res = await context.request.post('/__staging/test-login', { headers: { 'x-staging-key': KEY }, data: { as: email } });
  expect(res.status(), `test sign-in as ${email}`).toBe(200);
}

/**
 * A new page signed in as this person. The staging reset empties tour_progress, so test people start fresh: the
 * first-visit tour stays away unless `tour: true` (e2e/tour.spec.mjs).
 */
export async function pageAs(browser, email, { viewport = { width: 1280, height: 900 }, tour = false, ...opts } = {}) {
  // Contexts made by hand don't get the config's `use` options, so pass them here.
  const context = await browser.newContext({ baseURL: BASE, viewport, acceptDownloads: true, ...proxy, ...opts });
  if (!tour) await context.addInitScript(() => { try { localStorage.setItem('yondr-tour.off', '1'); } catch { /* ignore */ } });
  await signInAs(context, email);
  const page = await context.newPage();
  page.on('dialog', (d) => d.accept()); // confirm() before deleting
  return page;
}

/** One campaign as this page's person sees it through the API. */
export async function campaign(page, id = CAMPAIGN) {
  const res = await page.context().request.get('/api/sets/' + id);
  expect(res.status()).toBe(200);
  return res.json();
}
