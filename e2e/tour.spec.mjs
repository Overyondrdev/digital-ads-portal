// The ad library's tour (yondr-tour.js; handbook 13 "Tours"), against staging with fresh test people (global-setup
// resets staging, which empties tour_progress): first visit shows it once (it opens a campaign and comes back);
// Skip counts as seen; Help > Take the tour replays it; a new step after a version bump comes back once as a mini
// tour; viewers get Help, editors Review and Edit, admins People; the phone bottom card. TOUR_SHOTS=dir: screenshots.
import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadFixture, resetStaging } from '../scripts/seed-staging.mjs';
import { KEY, P, pageAs } from './helpers.mjs';

test.describe.configure({ mode: 'serial' });
// Fresh test people (the layout spec replays the tour, which counts as seen) and the sample campaigns.
test.beforeAll(async () => { await resetStaging(KEY); await loadFixture(KEY); });
const SHOTS = process.env.TOUR_SHOTS;
async function shot(page, name, el) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  await (el || page).screenshot({ path: join(SHOTS, `${name}.png`) });
}
const card = (page) => page.locator('.yt-card');
const title = (page) => page.locator('.yt-title');
const BUMP = () => {
  let real;
  Object.defineProperty(window, 'YondrTour', {
    configurable: true,
    get() { return real; },
    set(v) {
      const create = v.create;
      real = { ...v, create: (cfg) => create({ ...cfg, version: cfg.version + 1,
        steps: [...cfg.steps, { id: 'e2e-new', target: '.y-sb-search', title: 'Something new', body: 'A new feature, shown once to people who saw the tour.', since: cfg.version + 1, major: false }] }) };
    },
  });
};
const progress = async (page) => (await (await page.context().request.get('/api/tour?tour=ads')).json());
const replay = async (page) => { await page.locator('.y-sb [data-y-id="help"]').click(); await page.locator('[data-tour-replay]').click(); };

test('viewer, first visit: the full tour once; it opens a campaign and comes back; not again', async ({ browser }) => {
  const page = await pageAs(browser, P.viewer, { tour: true, deviceScaleFactor: SHOTS ? 2 : 1 });
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Start with a campaign' })).toBeVisible();
  await expect(page.locator('.yt-count')).toHaveText('1 of 3');
  await expect(page.locator('[data-yt-next]')).toBeFocused();
  const ring = await page.locator('.yt-ring').evaluate((e) => getComputedStyle(e).boxShadow);
  expect(ring).toContain('rgb(28, 48, 11)');
  expect(ring).not.toMatch(/218, 255, 107/);
  await shot(page, 'ads-step1-1280');
  await shot(page, 'ads-highlight', page.locator('.ccard').first());
  await page.locator('[data-yt-next]').click();
  await expect(title(page)).toHaveText('Find and download ads');
  await expect(page).toHaveURL(/\/c\/.+\/ads/);
  await shot(page, 'ads-step2-1280');
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('Need anything else?');
  await card(page).getByRole('button', { name: 'Done', exact: true }).click();
  await expect(card(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(async () => (await progress(page)).completed_at, { timeout: 10_000 }).toBeTruthy();
  await page.reload();
  await page.waitForTimeout(1500);
  await expect(card(page)).toHaveCount(0);
  await page.context().close();
});

test('editor: Skip counts as seen; Help > Take the tour replays it with Review and Edit', async ({ browser }) => {
  const page = await pageAs(browser, P.editor, { tour: true });
  await page.goto('/');
  await expect(card(page)).toBeVisible();
  await expect(page.locator('.yt-count')).toHaveText('1 of 4');
  await card(page).getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(card(page)).toHaveCount(0);
  await expect.poll(async () => (await progress(page)).seen_version, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  await page.reload();
  await page.waitForTimeout(1500);
  await expect(card(page)).toHaveCount(0);
  await replay(page);
  await expect(page.getByRole('dialog', { name: 'Start with a campaign' })).toBeVisible();
  for (const t of ['Find and download ads', 'Review waiting ads', 'Edit the copy']) { await page.keyboard.press('ArrowRight'); await expect(title(page)).toHaveText(t); }
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await page.context().close();
});

test('admin: People; a new step after a version bump is a mini tour, once', async ({ browser }) => {
  const page = await pageAs(browser, P.admin, { tour: true });
  await page.goto('/');
  await expect(page.locator('.yt-count')).toHaveText('1 of 5');
  for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300); }
  await expect(title(page)).toHaveText('Give people access');
  await card(page).getByRole('button', { name: 'Done', exact: true }).click();
  await page.context().addInitScript(BUMP);
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Something new' })).toBeVisible();
  await expect(page.locator('.yt-count')).toHaveText('New · 1 of 1');
  await card(page).getByRole('button', { name: 'Got it', exact: true }).click();
  await expect.poll(async () => (await progress(page)).seen_version, { timeout: 10_000 }).toBe(2);
  await page.reload();
  await page.waitForTimeout(1500);
  await expect(card(page)).toHaveCount(0);
  await page.context().close();
});

test('phone: a bottom card, no sideways scroll', async ({ browser }) => {
  const page = await pageAs(browser, P.editor2, { tour: true, viewport: { width: 375, height: 812 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await page.goto('/');
  await expect(card(page)).toBeVisible();
  const box = await card(page).boundingBox();
  expect(box.y + box.height).toBeGreaterThan(812 - 60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await shot(page, 'ads-phone-375');
  await card(page).getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(card(page)).toHaveCount(0);
  await page.context().close();
});
