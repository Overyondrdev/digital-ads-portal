// Layout check on the key pages at phone, tablet and desktop widths (e2e/layout.mjs, the shared helper from
// overyondr-website-v1 scripts/layout.mjs): no horizontal scroll, no text on an ad preview inside a card, no clipped headings/labels/buttons, nothing
// important under the feedback tab. Owner rule (handbook 13): previews and text never overlap; pages leave room for
// the feedback tab. Viewer, editor and admin each see different buttons, so each role is checked.
//   LAYOUT_WIDTHS=375,1440 to check other widths; LAYOUT_SHOTS=<dir> also saves a screenshot of every page (audits).
import { mkdirSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { BASE, CAMPAIGN, P, pageAs } from './helpers.mjs';
import { layoutProblems } from './layout.mjs';

const WIDTHS = (process.env.LAYOUT_WIDTHS || '375,768,1280').split(',').map(Number);
const SHOTS = process.env.LAYOUT_SHOTS || '';
const AD = `${CAMPAIGN}-h1-pouch-300x250`; // approved in the sample data
const WIDE = `${CAMPAIGN}-h1-pouch-728x90`;

// The ad library's own containers: campaign cards, ad cards, review-queue rows, thumbnails, the detail sheet.
const OPTS = {
  cards: '.card, .ccard, .camp, .thumb, .rq-row, .file, .hero-ad, .detail, [data-card]',
  // The selection checkbox sits on the ad preview on purpose (its own solid background).
  overlays: '.pick, .badges, [data-overlay]',
};

/** Wait until the app has rendered (no spinner), images have loaded and fonts are in. */
async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.locator('p.loading:visible')).toHaveCount(0);
  await page.evaluate(() => Promise.all([...document.images].map((i) => (i.loading = 'eager', i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; })))));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250); // dialog open animation
}

/** The feedback tab is the live widget; answer its API here so nothing from staging reaches the live feedback tool. */
async function quietFeedback(page) {
  const cors = { 'access-control-allow-origin': BASE, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type, x-yondr-feedback', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS', 'content-type': 'application/json' };
  await page.route('https://feedback.overyondrdev.com/api/**', (route) => route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: cors })
    : route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ email: P.viewer, name: 'Vic Viewer', admin: false, items: [], enabled: false }) }));
}

async function check(page, label, problems) {
  await settle(page);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png` });
  }
  for (const p of await layoutProblems(page, OPTS)) problems.push(`${label}: ${p}`);
}

const ROLES = ['viewer', 'editor', 'admin'];
for (const width of WIDTHS) {
  for (const who of ROLES) {
    test(`layout is clean at ${width}px for the ${who}`, async ({ browser }) => {
      const page = await pageAs(browser, P[who], { viewport: { width, height: width < 700 ? 800 : 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
      await quietFeedback(page);
      const problems = [];
      const at = (name) => `${name} at ${width}px (${who})`;
      const pages = [
        ['campaigns', '/'],
        ['overview', `/c/${CAMPAIGN}`],
        ['ads grid', `/c/${CAMPAIGN}/ads`],
        ['placements', `/c/${CAMPAIGN}/placements`],
        ['copy', `/c/${CAMPAIGN}/copy`],
        ['files', `/c/${CAMPAIGN}/files`],
        ['help', '/help'],
        ['help section', '/help#s-find'],
        ...(who !== 'viewer' ? [['campaign edit', `/c/${CAMPAIGN}/edit`], ['review queue', '/review']] : []),
        ...(who === 'admin' ? [['people', '/people']] : []),
      ];
      for (const [name, path] of pages) {
        await page.goto(path);
        await check(page, at(name), problems);
      }
      // The matrix view of the ads.
      await page.goto(`/c/${CAMPAIGN}/ads`);
      await settle(page);
      await page.getByRole('button', { name: 'Matrix', exact: true }).click();
      await check(page, at('ads matrix'), problems);
      await page.getByRole('button', { name: 'Grid', exact: true }).click();
      // An ad's details (a small and a wide ad), and the text editor for editors.
      for (const id of [AD, WIDE]) {
        await page.goto(`/c/${CAMPAIGN}/ads#ad=${id}`);
        await expect(page.locator('[data-detail]')).toBeVisible();
        await check(page, at(`details ${id.split('-').pop()}`), problems);
      }
      if (who !== 'viewer') {
        await page.goto(`/c/${CAMPAIGN}/ads#ad=${AD}/edit`);
        await expect(page.locator('[data-detail]').getByRole('heading', { name: /^Editing/ })).toBeVisible();
        await check(page, at('editor'), problems);
      }
      // The tour's first steps (its card is fixed over the page).
      await page.goto('/?tour=1');
      const tour = page.locator('.yt-card').first();
      if (await tour.waitFor({ timeout: 5000 }).then(() => true, () => false)) {
        for (let i = 0; i < 3; i++) {
          await check(page, at(`tour step ${i + 1}`), problems);
          const next = page.getByRole('button', { name: /^Next/ });
          if (!(await next.isVisible().catch(() => false))) break;
          await next.click();
          await page.waitForTimeout(500);
        }
      }
      await page.context().close();
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }
}
