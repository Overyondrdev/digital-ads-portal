// Test harness: runs the REAL Worker (wrangler.toml, the same bundle as a deploy) in local workerd with a fresh local
// D1 (all migrations applied) and R2, through wrangler's own API: no extra dependencies, no Cloudflare account.
// Locally, DEV_EMAIL signs everyone in; the X-Dev-Email header picks who (src/auth.ts, local development only).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { unstable_startWorker } from 'wrangler';

export const OWNER = 'olive.owner@overyondr.com';
export const ADMIN = 'ada.admin@overyondr.com';
export const EDITOR = 'eddie.editor@overyondr.com';
export const EDITOR2 = 'erin.editor@overyondr.com';
export const VIEWER = 'vic.viewer@overyondr.com';

/**
 * Start the Worker. env: undefined (production config) or 'staging'. vars: extra bindings (plain text).
 * fonts: put these paths into the local YONDR_FONTS bucket first (a few stand-in bytes each, never the real files).
 */
export async function startPortal({ env, vars = {}, fonts = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ads-portal-test-'));
  const db = env === 'staging' ? 'yondr-ad-portal-db-staging' : 'yondr-ad-portal-db';
  const quiet = { stdio: 'pipe', env: { ...process.env, CI: '1', WRANGLER_LOG: 'error' } };
  execFileSync('npx', ['wrangler', '-c', 'wrangler.toml', 'd1', 'migrations', 'apply', db, '--local', '--persist-to', dir, ...(env ? ['--env', env] : [])], quiet);
  if (fonts.length) {
    const stub = join(dir, 'stub.woff2');
    writeFileSync(stub, Buffer.from('wOF2'));
    for (const f of fonts) execFileSync('npx', ['wrangler', '-c', 'wrangler.toml', 'r2', 'object', 'put', `yondr-v1-licensed-fonts${f}`, '--local', '--persist-to', dir, '--file', stub, ...(env ? ['--env', env] : [])], quiet);
  }
  const bindings = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, { type: 'plain_text', value: v }]));
  const worker = await unstable_startWorker({ config: 'wrangler.toml', env, bindings, dev: { server: { port: 0 }, inspector: false, persist: dir, remote: false, logLevel: 'none' } });
  await worker.ready;
  const sqliteDir = join(dir, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  const file = readdirSync(sqliteDir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  const sql = new DatabaseSync(join(sqliteDir, file));
  return {
    worker,
    /** Direct access to the local D1 database (to arrange data and check what the API did). */
    sql,
    /**
     * A request as someone (X-Dev-Email), JSON body or FormData. Returns { status, body, headers, res }.
     * Changes (not GET/HEAD) carry what the app sends: X-Yondr-Ads: 1 and this site's Origin (CSRF protection).
     * Pass a header as null to leave it out (e.g. { 'x-yondr-ads': null } for a cross-site-style request).
     */
    async call(as, method, path, body, headers = {}) {
      const csrf = ['GET', 'HEAD'].includes(method) ? {} : { 'x-yondr-ads': '1', origin: 'http://localhost' };
      const all = Object.fromEntries(Object.entries({ ...csrf, ...headers }).filter(([, v]) => v !== null && v !== undefined));
      // FormData is encoded here (multipart bytes + boundary), so it reaches workerd intact.
      let payload = body && JSON.stringify(body), type = 'application/json';
      if (body instanceof FormData) {
        const r = new Response(body);
        type = r.headers.get('content-type');
        payload = Buffer.from(await r.arrayBuffer());
      }
      const res = await worker.fetch('http://localhost' + path, {
        method, redirect: 'manual',
        headers: { ...(as ? { 'x-dev-email': as } : {}), ...(body ? { 'content-type': type } : {}), ...all },
        body: payload,
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: res.status, body: json ?? text, headers: res.headers };
    },
    async close() {
      sql.close();
      await worker.dispose();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A staging-only test key pair (as in wrangler.toml [env.staging.vars] + the STAGING_TEST_PRIVATE_JWK secret). */
export async function testKeys(kid = 'staging-test-unit') {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey), priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return {
    STAGING_TEST_JWK: JSON.stringify({ kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y, kid }),
    STAGING_TEST_PRIVATE_JWK: JSON.stringify({ kty: priv.kty, crv: priv.crv, x: priv.x, y: priv.y, d: priv.d }),
  };
}

const NOW = '2026-12-01T10:00:00.000Z';
/** Arrange: people with roles, one campaign with ads in each status, a supporting file, a placement. Returns ids. */
export function arrange(sql) {
  for (const [email, role] of [[ADMIN, 'admin'], [EDITOR, 'editor'], [EDITOR2, 'editor'], [VIEWER, 'viewer']])
    sql.prepare('INSERT OR REPLACE INTO users (email, role, created_at, updated_at, tour_role) VALUES (?, ?, ?, ?, ?)').run(email, role, NOW, NOW, role);
  sql.prepare(`INSERT INTO ad_sets (id, name, copy, created_by, created_at, updated_at, status) VALUES ('camp', 'Camp', '{}', ?, ?, ?, 'active')`).run(EDITOR, NOW, NOW);
  const ad = (id, status, by = EDITOR, meta = '{}') =>
    sql.prepare(`INSERT INTO ads (id, set_id, title, variant, kind, format, width, height, bytes, r2_key, content_type, status, meta, uploaded_by, created_at, updated_at, poster_key)
      VALUES (?, 'camp', ?, 'pouch', 'still', 'PNG', 1, 1, 70, ?, 'image/png', ?, ?, ?, ?, ?, ?)`).run(id, 'Ad ' + id, `sets/camp/${id}.png`, status, meta, by, NOW, NOW, `sets/camp/${id}.png.poster.jpg`);
  ad('camp-ok', 'approved');
  ad('camp-review', 'in_review');
  ad('camp-changes', 'needs_changes');
  ad('camp-archived', 'archived');
  ad('camp-by-erin', 'in_review', EDITOR2);
  ad('camp-rerendered', 'in_review', EDITOR2, JSON.stringify({ rerenderedBy: EDITOR }));
  sql.prepare(`INSERT INTO set_files (r2_key, set_id, name, content_type, bytes, uploaded_by, created_at) VALUES ('sets/camp/files/brief.pdf', 'camp', 'Brief', 'application/pdf', 3, ?, ?)`).run(EDITOR, NOW);
  const p = sql.prepare(`INSERT INTO campaigns (set_id, name, channel, status, created_by, created_at, updated_at) VALUES ('camp', 'Display', 'google-display', 'live', ?, ?, ?) RETURNING id`).get(EDITOR, NOW, NOW);
  for (const a of ['camp-ok', 'camp-review']) sql.prepare('INSERT INTO campaign_ads (campaign_id, ad_id, added_by, added_at) VALUES (?, ?, ?, ?)').run(p.id, a, EDITOR, NOW);
  sql.prepare("INSERT INTO comments (ad_id, author_email, type, body, created_at) VALUES ('camp-review', ?, 'design', 'Secret draft note', ?)").run(EDITOR, NOW);
  return { placement: p.id };
}

/** A 1×1 PNG (dimensions are read from its header by the upload API). */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
export const pngForm = (fields = {}) => {
  const f = new FormData();
  f.append('file', new Blob([PNG], { type: 'image/png' }), 'test-ad.png');
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};
