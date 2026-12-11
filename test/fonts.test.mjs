// The brand fonts (Exposure, Milling; 205TF): served from the read-only YONDR_FONTS bucket at /fonts/*, only to a
// signed-in person, only known files, same-origin only (src/yondr-fonts.js; overyondr-website-v1 handbook 13
// "Brand type"). The app UI uses them; the ads (generator/ad.html, /render/*) keep their own open-licence fonts.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { YONDR_FONT_FILES } from '../src/yondr-fonts.js';
import { OWNER, VIEWER, startPortal } from './helpers.mjs';

const FONT = '/fonts/205tf-milling-triplex1mm-98ffbd27.woff2';
let p;
before(async () => { p = await startPortal({ vars: { DEV_EMAIL: OWNER, OWNER_EMAILS: OWNER }, fonts: [FONT] }); });
after(() => p?.close());

describe('/fonts/* signed in', () => {
  test('a brand font for anyone signed in (a viewer too): same-origin, private, cached for good, never a download', async () => {
    const r = await p.call(VIEWER, 'GET', FONT, null, { origin: 'https://v1.overyondrdev.com' });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'font/woff2');
    assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    assert.equal(r.headers.get('cache-control'), 'private, max-age=31536000, immutable');
    assert.equal(r.headers.get('content-disposition'), null);
  });
  test('unknown names, a listed file not in the bucket, and other methods: 404 / 405', async () => {
    assert.equal((await p.call(OWNER, 'GET', '/fonts/205tf-milling-other.woff2')).status, 404);
    assert.equal((await p.call(OWNER, 'GET', '/fonts/205tf-exposure-50-d8bdf740.woff2')).status, 404);
    assert.equal((await p.call(OWNER, 'GET', '/fonts/')).status, 404);
    assert.equal((await p.call(OWNER, 'POST', FONT)).status, 405);
  });
  test('the app and help load the shared type stylesheet first; every font it names is one the Worker serves', async () => {
    for (const page of ['/', '/help']) {
      const html = (await p.call(OWNER, 'GET', page)).body;
      const type = html.indexOf('<link rel="stylesheet" href="/yondr-type.css" />');
      assert.ok(type > 0 && type < html.indexOf('<link rel="stylesheet" href="/app.css" />'), page);
    }
    const css = await p.call(OWNER, 'GET', '/yondr-type.css');
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);
    const urls = [...css.body.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
    assert.ok(urls.length >= 10);
    for (const u of urls) assert.ok(YONDR_FONT_FILES.includes(u), u);
  });
  test('the ad template keeps its own open-licence fonts (ads are public deliverables)', async () => {
    const ad = (await p.call(OWNER, 'GET', '/render/ad.html')).body;
    assert.doesNotMatch(ad, /Yondr Exposure|Yondr Milling|yondr-type\.css|\/fonts\/205tf/);
  });
});

describe('/fonts/* signed out (no DEV_EMAIL)', () => {
  test('the sign-in redirect, never the font or the type stylesheet', async () => {
    const q = await startPortal({ fonts: [FONT] });
    try {
      for (const path of [FONT, '/yondr-type.css']) {
        const r = await q.call(null, 'GET', path);
        assert.equal(r.status, 302);
        assert.match(r.headers.get('location'), /^https:\/\/auth\.overyondrdev\.com\/login/);
      }
    } finally { await q.close(); }
  });
});
