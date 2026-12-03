#!/usr/bin/env node
// Fill the STAGING ad library (https://staging-ads.overyondrdev.com) with sample data: EMPTIES staging first, then
// loads two fictional campaigns with a few small ads from seed/ (in every review state) and their source photos, so
// copy edits re-render exactly as they do live. Fictional people only (src/test-people.js).
//
//   STAGING_TEST_SESSION_KEY=... npm run seed:staging
//
// It needs a staging CI key (README "Staging") and refuses any host but a staging one, so it can never touch the live
// ad library. The end-to-end tests (e2e/global-setup.mjs) use the same functions.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TEST_PEOPLE } from '../src/test-people.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BASE = (process.env.STAGING_URL || 'https://staging-ads.overyondrdev.com').replace(/\/+$/, '');
const TYPE = { jpg: 'image/jpeg', gif: 'image/gif', png: 'image/png', webp: 'image/webp' };

export const CAMPAIGN = 'staging-back-to-school';
export const SECOND = 'staging-spring-events';
const EDDIE = TEST_PEOPLE.editor.email;

// [manifest id suffix, status]: one campaign with ads in every state, a second with one approved and one in review.
const ADS = {
  [CAMPAIGN]: [
    ['h1-pouch-300x250', 'approved'],
    ['h1-pouch-728x90', 'approved'],
    ['h1-in-use-300x250', 'approved'],
    ['h1-pouch-320x50', 'in_review'],
    ['h1-in-use-320x50', 'in_review'],
    ['h2-pouch-300x250', 'needs_changes'],
  ],
  [SECOND]: [
    ['h3-pouch-300x250', 'approved'],
    ['h3-pouch-728x90', 'in_review'],
  ],
};

/** The sample data: { data: { sets, ads, files }, blobs: [{ key, type, bytes }] }. */
export function buildFixture() {
  const m = JSON.parse(readFileSync(join(root, 'seed/manifest.json'), 'utf8'));
  const c = JSON.parse(readFileSync(join(root, 'generator/campaign.json'), 'utf8'));
  const ts = new Date().toISOString();
  const blobs = [];
  const put = (key, file) => blobs.push({ key, type: TYPE[file.split('.').pop()], bytes: readFileSync(join(root, 'seed', file)) });
  const sets = [], ads = [], files = [];
  for (const [id, name, status, summary] of [
    [CAMPAIGN, 'Back to School 2027 (staging)', 'active', 'Fictional staging campaign: a few ads in every review state, for trying changes before they go live.'],
    [SECOND, 'Spring Events 2027 (staging)', 'planned', 'Fictional staging campaign with one approved ad and one in review.'],
  ]) {
    const key = (file) => `sets/${id}/${file}`;
    // Source photos as supporting files; the copy points at them so the editor's browser can re-render the ads.
    for (const s of m.sources || []) {
      put(key(s.file), s.file);
      files.push({ r2_key: key(s.file), set_id: id, name: s.name, alt: s.alt, content_type: TYPE[s.file.split('.').pop()], bytes: readFileSync(join(root, 'seed', s.file)).length, uploaded_by: EDDIE, created_at: ts });
    }
    const src = (part) => '/files/' + key((m.sources || []).find((x) => x.file.includes(part)).file);
    const copy = {
      eyebrow: c.eyebrow, cta: c.cta, ctaShort: c.ctaShort, source: c.source, sourceShort: c.sourceShort, longHeadline: c.longHeadline, stat: c.stat,
      headlines: c.headlines, sizes: c.sizes, concepts: c.concepts,
      photos: Object.fromEntries(Object.entries(c.photos).map(([k, p]) => [k, { src: src('in-use-' + k), alt: p.alt }])),
      pouch: { src: src('yondr-pouch.png'), alt: c.pouch.alt },
    };
    sets.push({ id, name, summary, copy, created_by: EDDIE, created_at: ts, updated_at: ts, status, owner_email: EDDIE });
    for (const [part, st] of ADS[id]) {
      const x = m.creatives.find((cr) => cr.id === `${m.id}-${part}`);
      if (!x) throw new Error('seed/manifest.json has no ' + part);
      const file = x.file.replace(m.id, id);
      put(key(file), x.file);
      if (x.poster) put(key(x.poster.replace(m.id, id)), x.poster);
      ads.push({
        id: `${id}-${part}`, set_id: id, title: `${x.headlineText} · ${x.conceptName} · ${x.w}×${x.h}`, headline: x.headlineText, variant: x.concept,
        kind: x.kind, format: x.format, width: x.w, height: x.h, bytes: x.bytes, r2_key: key(file), content_type: TYPE[x.file.split('.').pop()], status: st,
        meta: { headlineId: x.headline, desc: x.desc, size: x.size, sizeName: x.sizeName, duration: x.duration, frames: x.frames, generated: true },
        uploaded_by: EDDIE, created_at: ts, updated_at: ts, poster_key: x.poster ? key(x.poster.replace(m.id, id)) : null,
      });
    }
  }
  return { data: { sets, ads, files }, blobs };
}

function guard(key) {
  if (!/^https:\/\/staging-[\w-]+\.overyondrdev\.com$/.test(BASE)) throw new Error(`seed: ${BASE} is not a staging host`);
  if (!key) throw new Error('seed: set STAGING_TEST_SESSION_KEY (a staging CI key; README "Staging")');
}

/** POST /__staging/reset: empty staging and recreate the test people. */
export async function resetStaging(key = process.env.STAGING_TEST_SESSION_KEY) {
  guard(key);
  const res = await fetch(BASE + '/__staging/reset', { method: 'POST', headers: { 'x-staging-key': key } });
  if (!res.ok) throw new Error(`reset: ${res.status} ${await res.text()}`);
  return res.json();
}

/** POST /__staging/fixture: load the sample campaigns, ads and files. */
export async function loadFixture(key = process.env.STAGING_TEST_SESSION_KEY) {
  guard(key);
  const { data, blobs } = buildFixture();
  const form = new FormData();
  form.append('data', JSON.stringify(data));
  for (const b of blobs) form.append(b.key, new Blob([b.bytes], { type: b.type }), b.key.split('/').pop());
  const res = await fetch(BASE + '/__staging/fixture', { method: 'POST', headers: { 'x-staging-key': key }, body: form });
  if (!res.ok) throw new Error(`fixture: ${res.status} ${await res.text()}`);
  return res.json();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log('reset:', JSON.stringify(await resetStaging()));
    console.log('sample data:', JSON.stringify(await loadFixture()));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
