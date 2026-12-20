// The staging twin (https://staging-ads.overyondrdev.com, `wrangler deploy --env staging`). Everything here is OFF
// unless the Worker runs with STAGING = "1", which only [env.staging] in wrangler.toml sets (scripts/check-staging.mjs
// fails the build if the production config ever gets it). In production every /__staging/ path is a plain 404 and the
// test sign-in below never runs.
//
// What staging adds:
//   - A test sign-in for the fictional people in ./test-people.js: a `yondr_test_session` cookie (this host only), signed
//     with a staging-only key pair. It's verified by the unchanged ./yondr-session.js, given the staging PUBLIC key
//     (STAGING_TEST_JWK) instead of the real one. Production has no STAGING_TEST_JWK, so it can't accept one, and the
//     test key's kid never matches the real key's.
//   - Test sign-ins are handed out by POST /__staging/test-login to (a) the end-to-end tests, holding a CI key (the
//     GitHub secret STAGING_TEST_SESSION_KEY; only its SHA-256 is stored here), or (b) an owner signed in for real,
//     who wants to try the ad library as another role.
//   - POST /__staging/reset (CI key): empties the staging database and file bucket, then recreates the test people.
//   - POST /__staging/fixture (CI key): loads sample campaigns, ads and files (scripts/seed-staging.mjs builds them
//     from seed/), so the tests and people trying changes have real ads to work with.
//   - Nothing leaves staging: Slack messages and emails are kept in the Outbox (/__staging/outbox) instead of being sent.
//   - POST /__staging/reminders (CI key): runs the review reminders now, at any hour (staging has no crons); {days}
//     pretends that many more working days have passed, so freshly loaded sample ads count; {at} sets "now".
//   - POST /__staging/email-run (CI key): runs the scheduled email run (mentions due, summaries, reminders) as if it
//     were {at} (an ISO time; default now), so tests can wait 10 minutes or pick a working hour without waiting.
//   - A "STAGING · test data" ribbon on every page.

import { owners } from './roles';
import { TEST_EMAILS, TEST_PEOPLE } from './test-people.js';
import { loginUrl, readCookie, verifySession, yondrUser, SESSION_AUDIENCE, SESSION_ISSUER } from './yondr-session.js';

export interface StagingEnv {
  DB: D1Database;
  AD_ASSETS: R2Bucket;
  STAGING?: string; // "1" only in [env.staging]
  STAGING_TEST_JWK?: string; // public key of the staging test sign-in ([env.staging.vars])
  STAGING_TEST_PRIVATE_JWK?: string; // its private key (staging Worker secret)
  YONDR_AUTH_PUBLIC_JWK?: string;
  ALLOWED_EMAIL_DOMAINS?: string;
  OWNER_EMAILS?: string;
  DEFAULT_ROLE?: string;
}

export const TEST_COOKIE = 'yondr_test_session';
const TEST_SESSION_SECONDS = 2 * 3600;
const KEY_HEADER = 'x-staging-key';
const REPO = 'Overyondrdev/digital-ads-portal';

export const isStaging = (env: { STAGING?: string }) => env.STAGING === '1';

// ------------------------------------------------------------------ test sign-in

/** The fictional test person signed in on staging, or null (always null in production). */
export async function stagingTestUser(request: Request, env: StagingEnv): Promise<{ email: string } | null> {
  if (!isStaging(env) || !env.STAGING_TEST_JWK) return null;
  const token = readCookie(request, TEST_COOKIE);
  if (!token) return null;
  // The same verification as a real session, against the staging test key instead of the Yondr sign-in's key.
  const user = await verifySession(token, { YONDR_AUTH_PUBLIC_JWK: env.STAGING_TEST_JWK, ALLOWED_EMAIL_DOMAINS: env.ALLOWED_EMAIL_DOMAINS });
  return user && TEST_EMAILS.includes(user.email) ? { email: user.email } : null;
}

const b64u = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (o: unknown) => b64u(new TextEncoder().encode(JSON.stringify(o)));

/** A session token for a test person, signed with the staging-only private key (Worker secret STAGING_TEST_PRIVATE_JWK). */
export async function mintTestSession(env: StagingEnv, email: string): Promise<string> {
  if (!isStaging(env) || !env.STAGING_TEST_PRIVATE_JWK || !env.STAGING_TEST_JWK) throw new Error('test sign-in is not set up');
  const pub = JSON.parse(env.STAGING_TEST_JWK);
  const priv = JSON.parse(env.STAGING_TEST_PRIVATE_JWK);
  const key = await crypto.subtle.importKey('jwk', { kty: priv.kty, crv: priv.crv, x: priv.x, y: priv.y, d: priv.d },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const person = Object.values(TEST_PEOPLE).find((p) => p.email === email);
  const now = Math.floor(Date.now() / 1000);
  const h = enc({ alg: 'ES256', typ: 'JWT', kid: pub.kid });
  const p = enc({ typ: 'session', iss: SESSION_ISSUER, aud: SESSION_AUDIENCE, email, name: person?.name || null, staging_test: true,
    iat: now, nbf: now, exp: now + TEST_SESSION_SECONDS });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}

export const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Is this request carrying a valid (unrevoked) CI key? */
async function hasCiKey(request: Request, env: StagingEnv): Promise<boolean> {
  const key = request.headers.get(KEY_HEADER) || '';
  if (key.length < 32) return false;
  const hash = await sha256(key);
  const row = await env.DB.prepare('SELECT hash FROM staging_test_keys WHERE hash = ? AND revoked_at IS NULL').bind(hash).first();
  if (!row) return false;
  await env.DB.prepare('UPDATE staging_test_keys SET last_used_at = ? WHERE hash = ?').bind(new Date().toISOString(), hash).run();
  return true;
}

/** An owner signed in with their real Yondr account (never a test session). */
async function realOwner(request: Request, env: StagingEnv): Promise<string | null> {
  const user = await yondrUser(request, env);
  return user && owners(env).includes(user.email) ? user.email : null;
}

const sameOrigin = (request: Request, url: URL) => {
  const origin = request.headers.get('origin');
  try { return !!origin && new URL(origin).host === url.host; } catch { return false; }
};

// ------------------------------------------------------------------ staging-only tables (never in production)

let tablesReady = false;
export async function stagingTables(env: StagingEnv) {
  if (tablesReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS staging_test_keys (hash TEXT PRIMARY KEY, label TEXT NOT NULL, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS staging_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, kind TEXT,
      channel TEXT NOT NULL, text TEXT NOT NULL, link TEXT)`),
  ]);
  tablesReady = true;
}

/** Staging: keep the Slack message or email in the Outbox instead of sending it. */
export async function captureMessage(env: StagingEnv, kind: string, text: string, link: string, channel: 'slack' | 'email' = 'slack') {
  await stagingTables(env);
  await env.DB.prepare('INSERT INTO staging_outbox (created_at, kind, channel, text, link) VALUES (?, ?, ?, ?, ?)')
    .bind(new Date().toISOString(), kind, channel, text.slice(0, 4000), link.slice(0, 500)).run();
}

// ------------------------------------------------------------------ reset and sample data

/** Empty every table (not the CI keys) and the file bucket, then recreate the test people. */
export async function resetStaging(env: StagingEnv) {
  if (!isStaging(env)) throw new Error('not staging');
  await stagingTables(env);
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('d1_migrations', 'staging_test_keys')",
  ).all<{ name: string }>();
  await env.DB.batch([
    env.DB.prepare('PRAGMA defer_foreign_keys = on'),
    ...results.map((t) => env.DB.prepare(`DELETE FROM "${t.name.replace(/"/g, '')}"`)),
    env.DB.prepare("DELETE FROM sqlite_sequence WHERE name <> 'staging_test_keys'"),
  ]);
  let cursor: string | undefined;
  do {
    const page = await env.AD_ASSETS.list({ cursor, limit: 1000 });
    if (page.objects.length) await env.AD_ASSETS.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const ts = new Date().toISOString();
  await env.DB.batch(Object.values(TEST_PEOPLE).map((p) =>
    env.DB.prepare('INSERT INTO users (email, role, added_by, created_at, updated_at, tour_role) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(p.email, p.role, 'staging-reset', ts, ts, p.role)));
  return { people: TEST_EMAILS.length };
}

const KEY_RE = /^sets\/[a-z0-9-]+\/[a-z0-9./_-]+$/;
const cols = (row: Record<string, unknown>, allowed: string[]) => allowed.filter((k) => k in row);

/**
 * Load sample data (multipart: `data` = JSON { sets, ads, files }, plus one part per R2 key with the file's bytes).
 * Rows are written as given (fictional data from scripts/seed-staging.mjs); existing rows with the same id are replaced.
 */
export async function loadFixture(request: Request, env: StagingEnv) {
  const form = await request.formData();
  const data = JSON.parse(String(form.get('data') || '{}'));
  const SET_COLS = ['id', 'name', 'summary', 'copy', 'created_by', 'created_at', 'updated_at', 'status', 'start_date', 'end_date', 'owner_email', 'archived_at'];
  const AD_COLS = ['id', 'set_id', 'title', 'headline', 'variant', 'kind', 'format', 'width', 'height', 'bytes', 'r2_key', 'content_type', 'status',
    'meta', 'uploaded_by', 'created_at', 'updated_at', 'poster_key'];
  const FILE_COLS = ['r2_key', 'set_id', 'name', 'alt', 'content_type', 'bytes', 'uploaded_by', 'created_at'];
  const stmts: D1PreparedStatement[] = [];
  const insert = (table: string, row: Record<string, any>, allowed: string[]) => {
    const k = cols(row, allowed);
    stmts.push(env.DB.prepare(`INSERT OR REPLACE INTO ${table} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`)
      .bind(...k.map((c) => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c] ?? null))));
  };
  for (const s of data.sets || []) insert('ad_sets', s, SET_COLS);
  for (const a of data.ads || []) insert('ads', a, AD_COLS);
  for (const f of data.files || []) insert('set_files', f, FILE_COLS);
  let files = 0;
  for (const [key, value] of form.entries()) {
    if (key === 'data' || typeof value === 'string') continue;
    if (!KEY_RE.test(key) || key.includes('..')) throw new Error('bad file key ' + key);
    await env.AD_ASSETS.put(key, await value.arrayBuffer(), { httpMetadata: { contentType: value.type || 'application/octet-stream' } });
    files++;
  }
  if (stmts.length) await env.DB.batch(stmts);
  return { sets: (data.sets || []).length, ads: (data.ads || []).length, files };
}

// ------------------------------------------------------------------ pages and endpoints

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

function page(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${esc(title)} · Staging · Ad library</title>
<style>
body{margin:0;background:#FAFBF7;color:#1E1E1E;font:16px/1.5 'Inter Tight',Arial,sans-serif}
main{max-width:880px;margin:0 auto;padding:24px 16px 96px}
h1{font:500 30px/1.2 Fraunces,Georgia,serif;color:#1C300B;margin:8px 0 12px}
h2{font:500 21px/1.3 Fraunces,Georgia,serif;color:#1C300B;margin:28px 0 8px}
a{color:#1C300B}
.card{background:#fff;border:1px solid #E7ECDF;border-radius:12px;padding:14px 16px;margin:10px 0;overflow-wrap:anywhere}
.muted{color:#4F6B35;font-size:14px}
button{font:600 15px/1 'Inter Tight',Arial,sans-serif;background:#1C300B;color:#F4F9D1;border:0;border-radius:999px;padding:11px 18px;cursor:pointer}
button.alt{background:#DAFF6B;color:#1C300B}
button:focus-visible,a:focus-visible,input:focus-visible{outline:3px solid #9DAE7E;outline-offset:2px}
input{font:inherit;padding:9px 12px;border:1px solid #9DAE7E;border-radius:8px;max-width:100%}
pre{white-space:pre-wrap;font:14px/1.5 ui-monospace,Menlo,monospace;margin:8px 0 0}
code.key{display:block;padding:12px;background:#F4F9D1;border-radius:8px;font-size:15px;user-select:all;overflow-wrap:anywhere}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
form{margin:0}
</style></head><body>${RIBBON}<main><p class="muted"><a href="/">← Ad library (staging)</a> · <a href="/__staging/">Staging tools</a> · <a href="/__staging/outbox">Outbox</a></p>${body}</main></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-robots-tag': 'noindex' } },
  );
}

/** The ribbon on every staging page, so nobody mistakes it for the live ad library. */
export const RIBBON =
  '<div role="note" aria-label="Staging" style="position:fixed;z-index:2147483646;left:50%;bottom:10px;transform:translateX(-50%);max-width:calc(100% - 24px);box-sizing:border-box;background:#B3261E;color:#fff;font:700 13px/1.3 Arial,sans-serif;letter-spacing:.04em;padding:7px 14px;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.25);text-align:center;pointer-events:auto">STAGING · test data, not the live ad library · <a href="/__staging/outbox" style="color:#fff">Outbox</a> · <a href="/__staging/" style="color:#fff">Staging tools</a></div>';

/** The feedback tool's staging twin: staging pages load its widget, so nothing from staging reaches live feedback. */
export const STAGING_FEEDBACK = 'https://staging-feedback.overyondrdev.com';

/** Add the ribbon to an HTML response (staging only). */
export async function withRibbon(res: Response): Promise<Response> {
  if (!(res.headers.get('content-type') || '').includes('text/html') || !res.body) return res;
  const html = await res.text();
  if (html.includes('aria-label="Staging"')) return new Response(html, res);
  const out = html
    .replace(/<title>/i, '<title>[STAGING] ')
    .replace(/<body([^>]*)>/i, (m) => m + RIBBON)
    // The feedback widget from the feedback tool's staging twin (never the live tool from staging).
    .replace('https://feedback.overyondrdev.com/widget.js', `${STAGING_FEEDBACK}/widget.js`);
  const headers = new Headers(res.headers);
  headers.delete('etag');
  headers.delete('content-length');
  // no-transform: Cloudflare then leaves the page as it is and doesn't add its Web Analytics beacon (a zone setting for
  // overyondrdev.com): console noise on every staging page, nothing measured.
  const cc = headers.get('cache-control');
  headers.set('cache-control', cc ? (/no-transform/i.test(cc) ? cc : `${cc}, no-transform`) : 'no-cache, no-transform');
  return new Response(out, { status: res.status, headers });
}

/** A valid ISO time within a year of now, or undefined. */
const atTime = (v: unknown) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) && Math.abs(t - Date.now()) < 366 * 86_400_000 ? new Date(t).toISOString() : undefined;
};
const testCookie = (value: string, maxAge: number) => `${TEST_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;

/** Every /__staging/ path. `signedIn` is who is signed in (test or real person), or null. Returns 404 in production. */
export async function stagingRoute(request: Request, env: StagingEnv, url: URL, signedIn: string | null,
  hooks: { reminders?: (b: { days?: number; at?: string }) => Promise<unknown>; emailRun?: (b: { at?: string }) => Promise<unknown> } = {}): Promise<Response> {
  if (!isStaging(env)) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  await stagingTables(env);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  // ---- CI endpoints (CI key in the X-Staging-Key header) and the owner's "act as" form.
  if (path === '/__staging/test-login' && method === 'POST') {
    const form = (request.headers.get('content-type') || '').includes('application/x-www-form-urlencoded');
    const b: any = form ? Object.fromEntries(await request.formData()) : await request.json().catch(() => ({}));
    const as = String(b.as || '').trim().toLowerCase();
    const allowed = (await hasCiKey(request, env)) || (sameOrigin(request, url) && !!(await realOwner(request, env)));
    if (!allowed) return json({ error: 'A CI key (X-Staging-Key) or an owner signed in with their own account is required.' }, 403);
    if (!TEST_EMAILS.includes(as)) return json({ error: 'Not a staging test person.', people: TEST_EMAILS }, 400);
    const cookie = testCookie(await mintTestSession(env, as), TEST_SESSION_SECONDS);
    if (form) return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': cookie, 'cache-control': 'no-store' } });
    return json({ ok: true, email: as, expires_in: TEST_SESSION_SECONDS }, 200, { 'set-cookie': cookie });
  }
  if (path === '/__staging/test-logout' && method === 'POST') {
    if (!sameOrigin(request, url) && !(await hasCiKey(request, env))) return json({ error: 'Request blocked.' }, 403);
    return new Response(null, { status: 303, headers: { location: '/__staging/', 'set-cookie': testCookie('', 0), 'cache-control': 'no-store' } });
  }
  if (path === '/__staging/reset' && method === 'POST') {
    if (!(await hasCiKey(request, env))) return json({ error: 'A CI key (X-Staging-Key) is required.' }, 403);
    return json({ ok: true, ...(await resetStaging(env)) });
  }
  if (path === '/__staging/fixture' && method === 'POST') {
    if (!(await hasCiKey(request, env))) return json({ error: 'A CI key (X-Staging-Key) is required.' }, 403);
    try { return json({ ok: true, ...(await loadFixture(request, env)) }); } catch (e) { return json({ error: (e as Error).message }, 400); }
  }

  if (path === '/__staging/reminders' && method === 'POST') {
    if (!(await hasCiKey(request, env))) return json({ error: 'A CI key (X-Staging-Key) is required.' }, 403);
    const b: any = await request.json().catch(() => ({}));
    const days = Number.isInteger(b.days) && b.days >= 0 && b.days <= 30 ? b.days : undefined;
    return json({ ok: true, ...((await hooks.reminders?.({ days, at: atTime(b.at) })) as object) });
  }
  if (path === '/__staging/email-run' && method === 'POST') {
    if (!(await hasCiKey(request, env))) return json({ error: 'A CI key (X-Staging-Key) is required.' }, 403);
    const b: any = await request.json().catch(() => ({}));
    return json({ ok: true, ...((await hooks.emailRun?.({ at: atTime(b.at) })) as object) });
  }

  // ---- Everything else needs a sign-in (real or test), like the rest of the ad library.
  if (!signedIn)
    return method === 'GET' && !path.endsWith('.json')
      ? new Response(null, { status: 302, headers: { location: loginUrl(request), 'cache-control': 'no-store' } })
      : json({ error: 'Please sign in.' }, 401);

  if (path === '/__staging/outbox.json' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, created_at, kind, channel, text, link FROM staging_outbox ORDER BY id DESC LIMIT 200').all();
    return json({ items: results });
  }
  if (path === '/__staging/outbox' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, created_at, kind, channel, text, link FROM staging_outbox ORDER BY id DESC LIMIT 100').all<any>();
    return page('Outbox', `<h1>Outbox</h1><p>Every email and Slack message the staging ad library would have sent. Nothing here was sent; the newest 100
are shown. (Bell notifications are in the app as usual.) The outbox is emptied when staging is reset.</p>${
      results.length
        ? results.map((m) => `<div class="card"><div class="muted">${esc(m.created_at.replace('T', ' ').slice(0, 19))} UTC · ${esc(m.channel)} · ${esc(m.kind)}</div>
<pre>${esc(m.text)}</pre>${m.link ? `<div class="muted">Link: ${esc(m.link)}</div>` : ''}</div>`).join('')
        : '<p class="card">No messages yet.</p>'
    }`);
  }

  // ---- Owner tools: CI keys and "act as" (a real owner session only, never a test session).
  const owner = await realOwner(request, env);
  if (path === '/__staging/keys' && method === 'POST') {
    if (!owner || !sameOrigin(request, url)) return json({ error: 'Only an owner, signed in with their own account, can do this.' }, 403);
    const b = Object.fromEntries(await request.formData());
    if (b.revoke) {
      await env.DB.prepare('UPDATE staging_test_keys SET revoked_at = ? WHERE hash = ? AND revoked_at IS NULL').bind(new Date().toISOString(), String(b.revoke)).run();
      return new Response(null, { status: 303, headers: { location: '/__staging/' } });
    }
    const raw = new Uint8Array(32);
    crypto.getRandomValues(raw);
    const key = 'stgkey_' + b64u(raw);
    const label = String(b.label || 'GitHub Actions').slice(0, 80);
    await env.DB.prepare('INSERT INTO staging_test_keys (hash, label, created_by, created_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(key), label, owner, new Date().toISOString()).run();
    return page('New CI key', `<h1>Your new CI key</h1>
<p>Copy it now: it is shown <strong>only once</strong> and only its fingerprint is stored. Don't paste it into chat or email.</p>
<code class="key">${esc(key)}</code>
<h2>Add it to GitHub (one time)</h2>
<ol><li>Open <a href="https://github.com/${REPO}/settings/secrets/actions/new" rel="noreferrer" target="_blank">github.com/${REPO} → Settings → Secrets and variables → Actions → New repository secret</a>.</li>
<li>Name: <strong>STAGING_TEST_SESSION_KEY</strong></li><li>Secret: paste the key above, then <strong>Add secret</strong>.</li></ol>
<p>The end-to-end tests run against staging from then on. Revoke a key any time on the <a href="/__staging/">staging tools</a> page.</p>`);
  }
  if (path === '/__staging' && method === 'GET') {
    const keys = owner
      ? (await env.DB.prepare('SELECT hash, label, created_at, last_used_at FROM staging_test_keys WHERE revoked_at IS NULL ORDER BY created_at DESC').all<any>()).results
      : [];
    const acting = !!(await stagingTestUser(request, env));
    return page('Staging tools', `<h1>Staging: ad library</h1>
<p>This is the <strong>staging twin</strong> of the ad library: the next version of the code, with fictional people and sample campaigns.
Try changes here before they go live. Nothing you do here touches the live ad library, and no email or Slack message is sent (they go to the <a href="/__staging/outbox">Outbox</a>).</p>
<p class="muted">You are signed in as <strong>${esc(signedIn)}</strong>${acting ? ' (a staging test person)' : ''}.</p>
${acting ? `<form method="post" action="/__staging/test-logout"><button type="submit" class="alt">Stop acting as ${esc(signedIn)}</button></form>` : ''}
${owner
    ? `<h2>Try it as someone else</h2><p>Sign in as one of the fictional test people to see the ad library as their role (for 2 hours, on staging only).</p>
<div class="row">${Object.values(TEST_PEOPLE).map((p) =>
      `<form method="post" action="/__staging/test-login"><input type="hidden" name="as" value="${esc(p.email)}"><button type="submit">${esc(p.name)} · ${esc(p.role)}</button></form>`).join('')}</div>
<h2>CI keys for the end-to-end tests</h2>
<p>The automatic tests sign in as the test people with a CI key, kept as the GitHub secret <strong>STAGING_TEST_SESSION_KEY</strong>.</p>
${keys.map((k) => `<div class="card row"><span><strong>${esc(k.label)}</strong> · created ${esc(k.created_at.slice(0, 10))} · last used ${esc(k.last_used_at ? k.last_used_at.replace('T', ' ').slice(0, 16) : 'never')}</span><form method="post" action="/__staging/keys"><input type="hidden" name="revoke" value="${esc(k.hash)}"><button type="submit" class="alt">Revoke</button></form></div>`).join('')}
<form method="post" action="/__staging/keys" class="row"><label for="label">Label</label><input id="label" name="label" value="GitHub Actions" maxlength="80"><button type="submit">Create a CI key</button></form>`
    : '<p class="muted">Owners signed in with their own account also see the test sign-in and CI key tools here.</p>'}`);
  }
  return json({ error: 'Not found' }, 404);
}
