// yondr-ad-portal: the Yondr ad library at https://ads.overyondrdev.com
//
// Sign-in: the Yondr Google sign-in (auth.overyondrdev.com). The Worker verifies its session cookie (src/auth.ts);
// signed-out pages are sent to sign in, and API calls and files without a session get a 401.
//   /            the app (public/: index.html, app.js, app.css, brand files), bundled into the script (src/static.ts);
//                its pages: / (Campaigns), /c/<campaign>[/<tab>], /people
//   /files/<key> ad files from R2 (AD_ASSETS); the bucket itself is private
//   /api/*       JSON API over D1 (DB): campaigns (/api/sets), ads, uploads, copy edits, reviews, comments, placements,
//                supporting files, downloads, people
//   /render/*    the ad template (generator/ad.html + fonts) the portal uses to re-render ads after copy edits
//   /fonts/*     the licensed brand fonts (Exposure, Milling) from R2 (YONDR_FONTS), signed in only (./yondr-fonts.js)
// Who can do what: src/roles.ts (viewer / editor / admin).

import { serveStatic } from './static';
import { signedInEmail } from './auth';
import { loginUrl } from './yondr-session.js';
import { serveFont } from './yondr-fonts.js';
import { can, helpContacts, helpFeedback, log, seen, setTourRole, tourRole, usersApi, whoIs, type Who } from './roles';
import { editors, inbox, notify } from './notify';
import { getSettings, isAuthor, settingsApi } from './settings';
import { isStaging, stagingRoute, withRibbon } from './staging';
import { requestReview, reviewOutcome, reviewQueue, sendReminders } from './review';
import { emailPrefsApi, mention, mentionedPeople, runMailJobs, unsubscribe } from './mail-jobs';
import { UNSUBSCRIBE_PATH } from './email';
import { quietly, retry } from './resilience.js';
import { HUB_PREFIX, hubFetch } from './hub.js';
import { OPS_ORIGIN, OPS_ROLES_PATH, opsRoles } from './ops-roles';
import { tourGet, tourSave } from './tour';

interface Env {
  AD_ASSETS: R2Bucket;
  YONDR_FONTS?: R2Bucket; // the licensed brand fonts (read only; src/yondr-fonts.js serves /fonts/* after the sign-in)
  DB: D1Database;
  YONDR_AUTH_PUBLIC_JWK?: string; // public key of the Yondr Google sign-in (src/auth.ts)
  ALLOWED_EMAIL_DOMAINS?: string; // email domains allowed to sign in
  OWNER_EMAILS?: string; // secret: always admins (comma-separated)
  DEFAULT_ROLE?: string; // role for everyone else who signs in (viewer)
  DEV_EMAIL?: string; // local development only (.dev.vars); never set in production
  SLACK_WEBHOOK_URL?: string; // optional secret: Slack incoming webhook for notifications (src/notify.ts)
  SEPARATE_REVIEWER?: string; // optional: default of the "a different person must approve" setting (src/settings.ts)
  EMAIL_NOTIFICATIONS?: string; // optional: default of the "email people about reviews" setting
  RESEND_API_KEY?: string; // optional secret: Resend key (sending access) for email (src/email.ts); none = no email
  MAIL_FROM?: string; // sender address (ads@overyondrdev.com) and name
  MAIL_FROM_NAME?: string;
  APP_URL?: string; // the portal's address in links (default https://ads.overyondrdev.com; staging sets its own)
  STAGING?: string; // "1" only on the staging twin ([env.staging] in wrangler.toml; src/staging.ts)
  STAGING_TEST_JWK?: string; // staging only: public key of the test sign-in
  STAGING_TEST_PRIVATE_JWK?: string; // staging only (secret): its private key
  OPS_HEALTH_TOKEN?: string; // optional secret: lets Yondr Ops call GET /api/ops/health (same value as ADS_OPS_HEALTH_TOKEN there)
}

const STATUSES = ['in_review', 'approved', 'needs_changes', 'archived'];
const VARIANTS = ['pouch', 'in-use', 'motion', 'other'];
const CHANNELS = ['google-display', 'dv360', 'linkedin', 'meta', 'programmatic', 'direct-buy', 'email', 'website', 'other'];
const CAMPAIGN_STATUSES = ['planned', 'live', 'paused', 'ended'];
const COMMENT_TYPES = ['design', 'content', 'bug', 'idea', 'question', 'praise', 'other'];
const TYPES: Record<string, string> = { 'image/jpeg': 'JPEG', 'image/gif': 'GIF', 'image/png': 'PNG', 'image/webp': 'WEBP' };
const MAX_UPLOAD = 20 * 1024 * 1024;
const ID = /^[a-z0-9-]{2,160}$/;

const now = () => new Date().toISOString();
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const err = (status: number, message: string) => json({ error: message }, status);
const clip = (s: unknown, n: number) => String(s ?? '').trim().slice(0, n);
const date = (s: unknown) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const slug = (s: unknown) => clip(s, 80).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const url = (s: unknown) => { try { const u = new URL(clip(s, 1000)); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };
const parse = (s: string | null) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

// ------------------------------------------------------------------ who sees which ads (the API decides; the app only hides)
// Viewers only ever receive APPROVED ads: lists, counts, covers, comments, placement links, CSVs and files. Ads someone
// "deleted" (removed_at set) are hidden from everyone except admins (People → Deleted items), and nothing is erased.
const viewerOnly = (who: Who) => !can(who, 'editor');
/** SQL condition for the ads this person may see (alias = the ads table's alias). Fixed strings, no user input. */
const visibleAds = (who: Who, a = 'a') => `${a}.removed_at IS NULL` + (viewerOnly(who) ? ` AND ${a}.status = 'approved'` : '');
/** One ad, if this person may see it (else null: the API answers 404, as if it didn't exist). */
async function findAd(env: Env, id: string, who: Who): Promise<Record<string, any> | null> {
  return env.DB.prepare(`SELECT * FROM ads a WHERE a.id = ? AND ${visibleAds(who)}`).bind(id).first<Record<string, any>>();
}
const separateReviewerError = (n = 1) =>
  err(403, n === 1
    ? 'You uploaded or last edited this ad, so another editor needs to approve it. (Admin setting: a different person must approve each ad.)'
    : `${n} of these ads were uploaded or last edited by you, so another editor needs to approve them. (Admin setting: a different person must approve each ad.)`);


// ------------------------------------------------------------------ image size from the file header
function dimensions(b: Uint8Array, type: string): { width: number; height: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (type === 'image/png' && b.length > 24) return { width: dv.getUint32(16), height: dv.getUint32(20) };
  if (type === 'image/gif' && b.length > 10) return { width: dv.getUint16(6, true), height: dv.getUint16(8, true) };
  if (type === 'image/webp' && b.length > 30) {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === 'VP8X') return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (chunk === 'VP8 ') return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
    if (chunk === 'VP8L') { const v = dv.getUint32(21, true); return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
  }
  if (type === 'image/jpeg') {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: dv.getUint16(i + 7), height: dv.getUint16(i + 5) };
      i += 2 + dv.getUint16(i + 2);
    }
  }
  return null;
}
function animated(b: Uint8Array, type: string): boolean {
  if (type !== 'image/gif') return false;
  let frames = 0; // count image descriptors after graphic control extensions
  for (let i = 0; i < b.length - 3; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04 && ++frames > 1) return true;
  return false;
}

// ------------------------------------------------------------------ files
// Who may fetch a stored file. Admins: any (they preview deleted items). Editors: anything not deleted. Viewers: an
// approved ad's file or poster, or a campaign's supporting file. Everything else is a 404, as if it didn't exist.
export async function fileAllowed(env: Env, who: Who, key: string): Promise<boolean> {
  if (can(who, 'admin')) return true;
  const { results } = await env.DB.prepare(`SELECT 'ad' AS kind, status, removed_at FROM ads WHERE r2_key = ?1 OR poster_key = ?1
    UNION ALL SELECT 'file' AS kind, NULL AS status, removed_at FROM set_files WHERE r2_key = ?1`).bind(key).all<{ kind: string; status: string | null; removed_at: string | null }>();
  if (!viewerOnly(who)) return !results.length || results.some((r) => !r.removed_at);
  return results.some((r) => !r.removed_at && (r.kind === 'file' || r.status === 'approved'));
}

async function file(request: Request, env: Env, key: string, who: Who): Promise<Response> {
  if (!(await fileAllowed(env, who, key))) return new Response('Not found', { status: 404 });
  const obj = await env.AD_ASSETS.get(key, { onlyIf: request.headers });
  if (!obj) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  // Ad URLs carry ?v=<updated_at>, which changes whenever the file is replaced, so versioned requests can be
  // cached for good. Unversioned ones (old links) get an hour.
  const url = new URL(request.url);
  headers.set('cache-control', url.searchParams.has('v') ? 'private, max-age=31536000, immutable' : 'private, max-age=3600');
  headers.set('x-robots-tag', 'noindex');
  if (url.searchParams.has('download')) headers.set('content-disposition', `attachment; filename="${key.split('/').pop()}"`);
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers });
  return new Response(obj.body, { headers });
}

// ------------------------------------------------------------------ campaigns (table ad_sets)
// A campaign is the top of the library: its ads, placements (table `campaigns`), copy and supporting files.
// The table keeps its old name; the app calls these rows "campaigns" and the `campaigns` rows "placements".
const SET_STATUSES = ['planned', 'active', 'ended', 'archived'];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])$/;

// The ad shown on a campaign's card: the chosen cover, else a card-shaped (300x250-like) motion ad so the card moves,
// else a card-shaped still; approved first. Motion covers come with their poster (the still for reduced motion).
const COVER = (vis: string) => `(SELECT a.id FROM ads a WHERE a.set_id = s.id AND a.status != 'archived' AND ${vis}
    ORDER BY (a.id = s.cover_ad_id) DESC, (a.width >= a.height AND a.width <= a.height * 1.4) DESC, (a.kind = 'motion' AND a.poster_key IS NOT NULL) DESC,
      (a.status = 'approved') DESC, (a.width = 300 AND a.height = 250) DESC, a.id LIMIT 1)`;

async function listSets(env: Env, who: Who) {
  await seen(env, who.email);
  const vis = visibleAds(who);
  const { results } = await env.DB.prepare(`SELECT s.id, s.name, s.summary, s.status, s.start_date, s.end_date, s.owner_email, s.reviewer_email, s.sort_order,
      (SELECT MIN(a.updated_at) FROM ads a WHERE a.set_id = s.id AND a.status = 'in_review' AND ${vis}) AS oldest_review,
      s.created_at, s.updated_at, s.archived_at, ${COVER(vis)} AS cover_id,
      (SELECT COUNT(*) FROM ads a WHERE a.set_id = s.id AND a.status != 'archived' AND ${vis}) AS ad_count,
      (SELECT COUNT(*) FROM ads a WHERE a.set_id = s.id AND a.status = 'approved' AND ${vis}) AS approved,
      (SELECT COUNT(*) FROM ads a WHERE a.set_id = s.id AND a.status = 'in_review' AND ${vis}) AS in_review,
      (SELECT COUNT(*) FROM ads a WHERE a.set_id = s.id AND a.status = 'needs_changes' AND ${vis}) AS needs_changes,
      (SELECT COUNT(*) FROM campaigns c WHERE c.set_id = s.id AND c.removed_at IS NULL) AS placements,
      (SELECT COUNT(*) FROM campaigns c WHERE c.set_id = s.id AND c.status = 'live' AND c.removed_at IS NULL) AS live_placements,
      MAX(s.updated_at, COALESCE((SELECT MAX(a.updated_at) FROM ads a WHERE a.set_id = s.id AND ${vis}), ''), COALESCE((SELECT MAX(c.updated_at) FROM campaigns c WHERE c.set_id = s.id AND c.removed_at IS NULL), '')) AS last_activity
    FROM ad_sets s ORDER BY s.sort_order IS NULL, s.sort_order, s.created_at DESC`).all<any>();
  const coverIds = results.map((r) => r.cover_id).filter(Boolean);
  const covers: Record<string, any> = {};
  if (coverIds.length) {
    const rows = await env.DB.prepare(`SELECT id, r2_key, poster_key, kind, width, height, headline, title, bytes, updated_at, meta FROM ads WHERE id IN (${coverIds.map(() => '?').join(',')})`)
      .bind(...coverIds).all<any>();
    for (const { meta, ...r } of rows.results) covers[r.id] = { ...r, duration: parse(meta).duration || null };
  }
  return json({
    me: { email: who.email, role: who.role, owner: who.owner, tourRole: await tourRole(env, who.email), settings: await getSettings(env) },
    sets: results.map(({ cover_id, ...r }) => ({ ...r, status: r.status || 'active', cover: cover_id ? covers[cover_id] || null : null })),
  });
}

async function getSet(env: Env, id: string, who: Who) {
  const email = who.email;
  await seen(env, email);
  const set = await env.DB.prepare('SELECT * FROM ad_sets WHERE id = ?').bind(id).first<Record<string, any>>();
  if (!set) return err(404, 'Campaign not found.');
  const vis = visibleAds(who);
  const [ads, files, campaigns, links, reviews, mine, comments, downloads, sets, activity, recent] = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM ads a WHERE a.set_id = ? AND ${vis} ORDER BY a.id`).bind(id),
    env.DB.prepare('SELECT * FROM set_files WHERE set_id = ? AND removed_at IS NULL ORDER BY created_at').bind(id),
    env.DB.prepare(`SELECT c.*, (SELECT COUNT(*) FROM campaign_ads x JOIN ads a ON a.id = x.ad_id WHERE x.campaign_id = c.id AND ${vis}) AS ad_count
      FROM campaigns c WHERE c.set_id = ? AND c.removed_at IS NULL
      ORDER BY CASE c.status WHEN 'live' THEN 0 WHEN 'planned' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, c.updated_at DESC`).bind(id),
    env.DB.prepare(`SELECT x.campaign_id, x.ad_id FROM campaign_ads x JOIN campaigns c ON c.id = x.campaign_id JOIN ads a ON a.id = x.ad_id
      WHERE c.set_id = ? AND c.removed_at IS NULL AND ${vis}`).bind(id),
    env.DB.prepare(`SELECT r.ad_id, SUM(r.value = 1) AS up, SUM(r.value = -1) AS down FROM reviews r JOIN ads a ON a.id = r.ad_id WHERE a.set_id = ? AND ${vis} GROUP BY r.ad_id`).bind(id),
    env.DB.prepare(`SELECT r.ad_id, r.value FROM reviews r JOIN ads a ON a.id = r.ad_id WHERE a.set_id = ? AND r.email = ? AND ${vis}`).bind(id, email || ''),
    env.DB.prepare(`SELECT c.ad_id, COUNT(*) AS n FROM comments c JOIN ads a ON a.id = c.ad_id WHERE a.set_id = ? AND ${vis} GROUP BY c.ad_id`).bind(id),
    env.DB.prepare(`SELECT d.ad_id, COUNT(*) AS n FROM downloads d JOIN ads a ON a.id = d.ad_id WHERE a.set_id = ? AND ${vis} GROUP BY d.ad_id`).bind(id),
    // The campaign switcher's list (light: the Campaigns page asks GET /api/sets for the full cards).
    env.DB.prepare(`SELECT s.id, s.name, s.status, s.start_date, s.end_date, (SELECT COUNT(*) FROM ads a WHERE a.set_id = s.id AND a.status != 'archived' AND ${vis}) AS ad_count
      FROM ad_sets s ORDER BY s.sort_order IS NULL, s.sort_order, s.created_at DESC`),
    // Recent activity in this campaign: what the activity log recorded for it, and the latest comments on its ads.
    env.DB.prepare('SELECT id, actor, action, detail, created_at FROM activity WHERE target = ? ORDER BY id DESC LIMIT 12').bind(id),
    env.DB.prepare(`SELECT c.id, c.ad_id, c.author_email, c.type, substr(c.body, 1, 160) AS body, c.created_at, a.title AS ad_title FROM comments c JOIN ads a ON a.id = c.ad_id
      WHERE a.set_id = ? AND ${vis} ORDER BY c.id DESC LIMIT 8`).bind(id),
  ]);
  const per: Record<string, any> = {};
  const at = (k: string) => (per[k] ||= { campaigns: [], up: 0, down: 0, mine: 0, comments: 0, downloads: 0 });
  for (const r of links.results as any[]) at(r.ad_id).campaigns.push(r.campaign_id);
  for (const r of reviews.results as any[]) Object.assign(at(r.ad_id), { up: r.up || 0, down: r.down || 0 });
  for (const r of mine.results as any[]) at(r.ad_id).mine = r.value;
  for (const r of comments.results as any[]) at(r.ad_id).comments = r.n;
  for (const r of downloads.results as any[]) at(r.ad_id).downloads = r.n;
  return json({
    me: { email, role: who.role, owner: who.owner, tourRole: await tourRole(env, email), settings: await getSettings(env) },
    sets: sets.results,
    set: { ...set, status: set.status || 'active', copy: parse(set.copy) },
    ads: (ads.results as any[]).map((a) => ({ ...a, meta: parse(a.meta), stats: at(a.id) })),
    files: files.results,
    campaigns: campaigns.results,   // placements (kept as "campaigns" so older pages still work)
    activity: (activity.results as any[]).map((a) => ({ ...a, detail: parse(a.detail) })),
    comments: recent.results,
    channels: CHANNELS,
  });
}

// Campaign fields from a form. partial: only the fields sent (PATCH).
function setFields(b: any, partial: boolean): { out?: Record<string, unknown>; error?: string } {
  const out: Record<string, unknown> = {};
  if (!partial || 'name' in b) { const n = clip(b.name, 120); if (!n) return { error: 'Give the campaign a name.' }; out.name = n; }
  if ('summary' in b) out.summary = clip(b.summary, 1000) || null;
  if ('status' in b) { if (!SET_STATUSES.includes(b.status)) return { error: 'Choose planned, active or ended.' }; out.status = b.status; }
  for (const k of ['start_date', 'end_date']) if (k in b) {
    if (b[k] && !date(b[k])) return { error: 'Use dates like 2027-01-31.' };
    out[k] = date(b[k]);
  }
  if ('owner_email' in b) {
    const o = clip(b.owner_email, 200).toLowerCase();
    if (o && !EMAIL.test(o)) return { error: 'Pick the owner from the list, or leave it empty.' };
    out.owner_email = o || null;
  }
  if ('reviewer_email' in b) {
    const r = clip(b.reviewer_email, 200).toLowerCase();
    if (r && !EMAIL.test(r)) return { error: 'Pick the reviewer from the list, or leave it empty (every editor reviews).' };
    out.reviewer_email = r || null;
  }
  for (const k of ['study_url', 'release_url']) if (k in b) {
    const raw = clip(b[k], 1000);
    if (raw && !url(raw)) return { error: 'Links must be full web addresses, starting with https://' };
    out[k] = raw ? url(raw) : null;
  }
  if ('sort_order' in b) out.sort_order = Number.isInteger(b.sort_order) ? b.sort_order : null;
  return { out };
}
const datesInOrder = (start: unknown, end: unknown) => !start || !end || String(start) <= String(end);
// A campaign's reviewer must be able to approve: an editor or admin (or an owner).
async function reviewerProblem(env: Env, email: unknown): Promise<string | null> {
  if (!email) return null;
  const r = await whoIs(env, String(email));
  return can(r, 'editor') ? null : `${String(email)} can’t approve ads yet. An admin can make them an editor (People), or leave the reviewer empty.`;
}

async function createSet(request: Request, env: Env, who: Who) {
  const b: any = await request.json().catch(() => ({}));
  const { out, error } = setFields(b, false);
  if (error || !out) return err(400, error || 'Invalid campaign.');
  if (!datesInOrder(out.start_date, out.end_date)) return err(400, 'The end date is before the start date.');
  if (out.status === 'archived') return err(400, 'A new campaign can’t start archived.');
  const rp = await reviewerProblem(env, out.reviewer_email);
  if (rp) return err(400, rp);
  // The address (slug) is chosen once: ad ids and file keys start with it, so it can’t change later.
  const chosen = typeof b.id === 'string' && b.id.trim() !== '';
  let id = chosen ? String(b.id).trim().toLowerCase() : slug(out.name);
  if (chosen && !SLUG.test(id)) return err(400, 'The address can use lowercase letters, numbers and hyphens (2 to 60), and can’t start or end with a hyphen.');
  if (!SLUG.test(id)) id = 'campaign-' + Date.now().toString(36);
  if (await env.DB.prepare('SELECT 1 FROM ad_sets WHERE id = ?').bind(id).first()) {
    if (chosen) return err(409, 'Another campaign already uses that address. Choose a different one.');
    id = (id.slice(0, 50) + '-' + Date.now().toString(36)).slice(0, 60);
  }
  const ts = now();
  await env.DB.prepare(`INSERT INTO ad_sets (id, name, summary, study_url, release_url, copy, created_by, created_at, updated_at, status, start_date, end_date, owner_email, sort_order, reviewer_email)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, out.name, out.summary ?? null, out.study_url ?? null, out.release_url ?? null, '{}', who.email, ts, ts, out.status || 'active',
      out.start_date ?? null, out.end_date ?? null, out.owner_email === undefined ? who.email : out.owner_email, out.sort_order ?? null, out.reviewer_email ?? null).run();
  await log(env, who.email, 'campaign_created', id, { name: out.name });
  return json({ id }, 201);
}

async function updateSet(request: Request, env: Env, id: string, who: Who) {
  const set = await env.DB.prepare('SELECT * FROM ad_sets WHERE id = ?').bind(id).first<Record<string, any>>();
  if (!set) return err(404, 'Campaign not found.');
  const b: any = await request.json().catch(() => ({}));
  if ('id' in b && b.id !== id) return err(400, 'A campaign’s address can’t change: its ads and files are stored under it.');
  const { out, error } = setFields(b, true);
  if (error || !out) return err(400, error || 'Invalid campaign.');
  if ('cover_ad_id' in b) {
    if (b.cover_ad_id && !(await env.DB.prepare('SELECT 1 FROM ads WHERE id = ? AND set_id = ? AND removed_at IS NULL').bind(String(b.cover_ad_id), id).first()))
      return err(400, 'That ad isn’t in this campaign.');
    out.cover_ad_id = b.cover_ad_id || null;
  }
  if ('reviewer_email' in out && out.reviewer_email !== set.reviewer_email) { const rp = await reviewerProblem(env, out.reviewer_email); if (rp) return err(400, rp); }
  const start = 'start_date' in out ? out.start_date : set.start_date, end = 'end_date' in out ? out.end_date : set.end_date;
  if (!datesInOrder(start, end)) return err(400, 'The end date is before the start date.');
  if ('status' in out && out.status !== set.status) out.archived_at = out.status === 'archived' ? now() : null;
  const keys = Object.keys(out).filter((k) => out[k] !== set[k]);
  if (!keys.length) return json({ ok: true, changed: [] });
  await env.DB.prepare(`UPDATE ad_sets SET ${keys.map((k) => k + ' = ?').join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => out[k]), now(), id).run();
  const action = keys.includes('status') && out.status === 'archived' ? 'campaign_archived' : keys.includes('status') && set.status === 'archived' ? 'campaign_restored' : 'campaign_updated';
  await log(env, who.email, action, id, { changed: keys.filter((k) => k !== 'archived_at') });
  return json({ ok: true, changed: keys });
}

// Archived campaigns are read-only (restore one to change it again). Returns an error response, or null to go on.
async function writable(env: Env, setId: string): Promise<Response | null> {
  const s = await env.DB.prepare('SELECT status FROM ad_sets WHERE id = ?').bind(setId).first<{ status: string }>();
  if (!s) return err(404, 'Campaign not found.');
  if (s.status === 'archived') return err(409, 'This campaign is archived. Restore it to make changes.');
  return null;
}

// ------------------------------------------------------------------ supporting files (the Files tab)
const FILE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf' };
async function uploadSetFile(request: Request, env: Env, setId: string, email: string) {
  const form = await request.formData().catch(() => null);
  const f = form?.get('file');
  if (!form || !f || typeof f === 'string') return err(400, 'Choose a file to upload.');
  const ext = FILE_TYPES[f.type];
  if (!ext) return err(400, 'Upload a JPEG, PNG, GIF, WebP or PDF file.');
  if (f.size > MAX_UPLOAD) return err(400, 'That file is over 20 MB.');
  const base = (slug(f.name.replace(/\.[a-z0-9]+$/i, '')) || 'file').slice(0, 60);
  const key = `sets/${setId}/files/${Date.now().toString(36)}-${base}.${ext}`;
  const name = clip(form.get('name'), 120) || f.name.slice(0, 120);
  await env.AD_ASSETS.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: f.type }, customMetadata: { uploadedBy: email, originalName: f.name.slice(0, 200) } });
  await env.DB.prepare('INSERT INTO set_files (r2_key, set_id, name, alt, content_type, bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(key, setId, name, clip(form.get('alt'), 300) || null, f.type, f.size, email, now()).run();
  await log(env, email, 'file_uploaded', setId, { name });
  return json({ key }, 201);
}
async function deleteSetFile(env: Env, setId: string, key: string, who: Who) {
  const row = await env.DB.prepare('SELECT * FROM set_files WHERE r2_key = ? AND set_id = ? AND removed_at IS NULL').bind(key, setId).first<Record<string, any>>();
  if (!row) return err(404, 'File not found in this campaign.');
  if (row.uploaded_by !== who.email && !can(who, 'admin')) return err(403, 'Only the person who uploaded this file, or an admin, can delete it.');
  // Never erased: hidden from everyone but admins, who can restore it (the file stays in R2).
  await env.DB.prepare('UPDATE set_files SET removed_at = ?, removed_by = ? WHERE r2_key = ?').bind(now(), who.email, key).run();
  await log(env, who.email, 'file_deleted', setId, { name: row.name, key });
  return json({ ok: true });
}

// ------------------------------------------------------------------ ads
// Motion ads get a still poster (their end card) for the grid. The browser makes it and sends it as "poster".
async function savePoster(env: Env, form: FormData, key: string): Promise<string | null> {
  const p = form.get('poster');
  if (!p || typeof p === 'string' || !['image/jpeg', 'image/webp'].includes(p.type) || p.size > 600_000) return null;
  const pkey = key + '.poster.' + (p.type === 'image/webp' ? 'webp' : 'jpg');
  await env.AD_ASSETS.put(pkey, await p.arrayBuffer(), { httpMetadata: { contentType: p.type } });
  return pkey;
}
async function upload(request: Request, env: Env, setId: string, who: Who) {
  const email = who.email;
  const blocked = await writable(env, setId);
  if (blocked) return blocked;
  const form = await request.formData().catch(() => null);
  const f = form?.get('file');
  if (!form || !f || typeof f === 'string') return err(400, 'Choose a file to upload.');
  const type = f.type;
  if (!TYPES[type]) return err(400, 'Upload a JPEG, GIF, PNG or WebP image.');
  if (f.size > MAX_UPLOAD) return err(400, 'That file is over 20 MB.');
  const bytes = new Uint8Array(await f.arrayBuffer());
  const dims = dimensions(bytes, type);
  if (!dims || !dims.width || !dims.height) return err(400, 'That image could not be read.');
  const isMotion = animated(bytes, type);
  const base = slug(f.name.replace(/\.[a-z0-9]+$/i, '')) || 'ad';
  const id = `${setId}-up-${Date.now().toString(36)}-${base}`.slice(0, 150);
  const ext = { 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/png': 'png', 'image/webp': 'webp' }[type];
  const key = `sets/${setId}/uploads/${id}.${ext}`;
  const variant = VARIANTS.includes(String(form.get('variant'))) ? String(form.get('variant')) : isMotion ? 'motion' : 'other';
  const status = STATUSES.includes(String(form.get('status'))) ? String(form.get('status')) : 'in_review';
  // A different person must approve: an upload can't start as Approved (its uploader would be approving it).
  if (status === 'approved' && (await getSettings(env)).separate_reviewer) return separateReviewerError();
  const ts = now();
  await env.AD_ASSETS.put(key, bytes, { httpMetadata: { contentType: type }, customMetadata: { uploadedBy: email, originalName: f.name.slice(0, 200) } });
  const posterKey = isMotion ? await savePoster(env, form, key) : null;
  await env.DB.prepare(`INSERT INTO ads (id, set_id, title, headline, variant, kind, format, width, height, bytes, r2_key, content_type, status,
      campaign_start, campaign_end, meta, uploaded_by, created_at, updated_at, poster_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, setId, clip(form.get('title'), 200) || f.name.slice(0, 200), clip(form.get('headline'), 200) || null, variant, isMotion ? 'motion' : 'still',
      TYPES[type], dims.width, dims.height, bytes.length, key, type, status, date(form.get('campaign_start')), date(form.get('campaign_end')),
      JSON.stringify({ desc: clip(form.get('desc'), 300) || undefined, originalName: f.name.slice(0, 200) }), email, ts, ts, posterKey).run();
  return json({ id }, 201);
}

async function updateAd(request: Request, env: Env, id: string, who: Who, ctx: ExecutionContext) {
  const ad = await findAd(env, id, who);
  if (!ad) return err(404, 'Ad not found.');
  const b: any = await request.json().catch(() => ({}));
  if (b.status === 'approved' && ad.status !== 'approved' && isAuthor(ad, who.email) && (await getSettings(env)).separate_reviewer) return separateReviewerError();
  const sets: string[] = [];
  const args: unknown[] = [];
  if ('title' in b) { const t = clip(b.title, 200); if (!t) return err(400, 'The title can’t be empty.'); sets.push('title = ?'); args.push(t); }
  if ('headline' in b) { sets.push('headline = ?'); args.push(clip(b.headline, 200) || null); }
  if ('status' in b) { if (!STATUSES.includes(b.status)) return err(400, 'Unknown status.'); sets.push('status = ?'); args.push(b.status); }
  if ('campaign_start' in b) { sets.push('campaign_start = ?'); args.push(date(b.campaign_start)); }
  if ('campaign_end' in b) { sets.push('campaign_end = ?'); args.push(date(b.campaign_end)); }
  if (!sets.length) return err(400, 'Nothing to change.');
  await env.DB.prepare(`UPDATE ads SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...args, now(), id).run();
  if (b.status !== ad.status && (b.status === 'needs_changes' || b.status === 'approved')) await quietly('review outcome', () => reviewOutcome(env, [id], b.status, who, ctx));
  return json({ ok: true });
}

// Several ads at once (Set status, Approve selected, the review queue).
async function bulkStatus(request: Request, env: Env, who: Who, ctx: ExecutionContext) {
  const b: any = await request.json().catch(() => ({}));
  const ids = (Array.isArray(b.ids) ? b.ids : []).filter((x: unknown) => typeof x === 'string' && ID.test(x)).slice(0, 500);
  if (!ids.length) return err(400, 'Choose some ads.');
  if (!STATUSES.includes(b.status)) return err(400, 'Unknown status.');
  // Pages send the campaign they show: every ad must belong to it (no changes across campaigns by mistake).
  const rows = (await env.DB.prepare(`SELECT id, set_id, status, uploaded_by, meta FROM ads WHERE removed_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<any>()).results;
  if (rows.length !== new Set(ids).size) return err(400, 'Some of those ads no longer exist. Reload the page and try again.');
  if (typeof b.set_id === 'string' && rows.some((r) => r.set_id !== b.set_id)) return err(400, 'Some of those ads aren’t in this campaign. Reload the page and try again.');
  if (b.status === 'approved' && (await getSettings(env)).separate_reviewer) {
    const own = rows.filter((r) => r.status !== 'approved' && isAuthor(r, who.email)).length;
    if (own) return separateReviewerError(own);
  }
  const ts = now();
  await env.DB.batch(ids.map((id: string) => env.DB.prepare('UPDATE ads SET status = ?, updated_at = ? WHERE id = ?').bind(b.status, ts, id)));
  // Tell the authors about the ads whose status actually changed (bell + email; src/review.ts).
  if (b.status === 'needs_changes' || b.status === 'approved') await quietly('review outcome', () => reviewOutcome(env, rows.filter((r) => r.status !== b.status).map((r) => r.id), b.status, who, ctx));
  return json({ ok: true, count: ids.length });
}

async function deleteAd(env: Env, id: string, who: Who) {
  const email = who.email;
  const ad = await findAd(env, id, who);
  if (!ad) return err(404, 'Ad not found.');
  if (ad.uploaded_by !== email && !can(who, 'admin')) return err(403, 'Only the person who uploaded this ad, or an admin, can delete it. You can archive it instead.');
  // Never erased: the ad, its comments, reviews, downloads, placement links and its file in R2 are all kept. It's hidden
  // from everyone except admins, who can restore it (People → Deleted items).
  await env.DB.prepare('UPDATE ads SET removed_at = ?, removed_by = ? WHERE id = ?').bind(now(), email, id).run();
  await log(env, email, 'ad_deleted', ad.set_id, { id, title: ad.title });
  return json({ ok: true });
}

async function review(request: Request, env: Env, id: string, email: string, who: Who, ctx: ExecutionContext) {
  if (!(await findAd(env, id, who))) return err(404, 'Ad not found.');
  const { value } = (await request.json().catch(() => ({}))) as any;
  const v = value === 1 || value === -1 ? value : 0;
  if (v) await env.DB.prepare(`INSERT INTO reviews (ad_id, email, value, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(ad_id, email) DO UPDATE SET value = excluded.value, created_at = excluded.created_at`).bind(id, email, v, now()).run();
  else await env.DB.prepare('DELETE FROM reviews WHERE ad_id = ? AND email = ?').bind(id, email).run();
  if (v === -1) await quietly('review outcome', () => reviewOutcome(env, [id], 'needs_changes', who, ctx));
  const r = await env.DB.prepare('SELECT SUM(value = 1) AS up, SUM(value = -1) AS down FROM reviews WHERE ad_id = ?').bind(id).first<any>();
  return json({ up: r?.up || 0, down: r?.down || 0, mine: v });
}

async function comments(env: Env, id: string, who: Who) {
  if (!(await findAd(env, id, who))) return err(404, 'Ad not found.');
  const [c, r] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM comments WHERE ad_id = ? ORDER BY created_at DESC LIMIT 200').bind(id),
    env.DB.prepare('SELECT email, value FROM reviews WHERE ad_id = ? ORDER BY created_at DESC').bind(id),
  ]);
  return json({ items: c.results, reviews: r.results });
}

async function addComment(request: Request, env: Env, id: string, who: Who, ctx: ExecutionContext) {
  const email = who.email;
  const ad = await findAd(env, id, who);
  if (!ad) return err(404, 'Ad not found.');
  const b: any = await request.json().catch(() => ({}));
  const body = clip(b.body, 5000);
  if (!body) return err(400, 'Write a comment first.');
  await env.DB.prepare('INSERT INTO comments (ad_id, author_email, type, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, email, COMMENT_TYPES.includes(b.type) ? b.type : 'other', body, now()).run();
  // @mentioned people (who can see the ad) get their own note and, after 10 minutes, an email (src/mail-jobs.ts).
  const mentioned = await quietly('mentions', () => mentionedPeople(env, body, { status: String(ad.status) }, email), [] as string[]);
  await quietly('mention', () => mention(env, mentioned, { actor: email, setId: ad.set_id, adId: id, title: ad.title, body }, ctx));
  // Editors hear about suggestions and comments; the uploader hears about comments on their ad (bell only).
  const name = email.split('@')[0];
  const suggestion = b.type === 'content';
  await notify(env, [...(await editors(env)), ad.uploaded_by].filter((e) => !mentioned.includes(e)), { kind: suggestion ? 'suggestion' : 'comment', actor: email, setId: ad.set_id, adId: id,
    text: `${name} ${suggestion ? 'suggested a change on' : 'commented on'} ${ad.title}: “${body.slice(0, 140)}${body.length > 140 ? '…' : ''}”` }, ctx);
  return comments(env, id, who);
}

async function downloads(request: Request, env: Env, who: Who) {
  const email = who.email;
  const b: any = await request.json().catch(() => ({}));
  const ids = (Array.isArray(b.ids) ? b.ids : []).filter((x: unknown) => typeof x === 'string' && ID.test(x)).slice(0, 500);
  if (ids.length) {
    const ts = now();
    // Only ads this person may see are counted.
    await env.DB.batch(ids.map((id: string) => env.DB.prepare(`INSERT INTO downloads (ad_id, email, created_at) SELECT a.id, ?, ? FROM ads a WHERE a.id = ? AND ${visibleAds(who)}`).bind(email, ts, id)));
  }
  return json({ ok: true });
}

// ------------------------------------------------------------------ campaigns
function campaignFields(b: any, partial: boolean): { out?: Record<string, unknown>; error?: string } {
  const out: Record<string, unknown> = {};
  if (!partial || 'name' in b) { const n = clip(b.name, 120); if (!n) return { error: 'Give the campaign a name.' }; out.name = n; }
  if ('channel' in b) out.channel = CHANNELS.includes(b.channel) ? b.channel : 'other';
  if ('status' in b) { if (!CAMPAIGN_STATUSES.includes(b.status)) return { error: 'Unknown status.' }; out.status = b.status; }
  if ('start_date' in b) out.start_date = date(b.start_date);
  if ('end_date' in b) out.end_date = date(b.end_date);
  if ('owner_email' in b) out.owner_email = clip(b.owner_email, 200).toLowerCase() || null;
  if ('notes' in b) out.notes = clip(b.notes, 4000) || null;
  return { out };
}

// A placement only takes ads from its own campaign: anything else is refused before writing.
async function setCampaignAds(env: Env, id: number, add: string[], remove: string[], email: string): Promise<string | null> {
  if (add.length) {
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ads a JOIN campaigns c ON c.set_id = a.set_id WHERE c.id = ? AND a.removed_at IS NULL AND a.id IN (${add.map(() => '?').join(',')})`)
      .bind(id, ...add).first<{ n: number }>();
    if ((n?.n || 0) !== new Set(add).size) return 'Some of those ads belong to another campaign. A placement can only use its own campaign’s ads.';
  }
  const ts = now();
  await env.DB.batch([
    ...add.map((a) => env.DB.prepare('INSERT OR IGNORE INTO campaign_ads (campaign_id, ad_id, added_by, added_at) SELECT ?, id, ?, ? FROM ads WHERE id = ?').bind(id, email, ts, a)),
    ...remove.map((a) => env.DB.prepare('DELETE FROM campaign_ads WHERE campaign_id = ? AND ad_id = ?').bind(id, a)),
    env.DB.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').bind(ts, id),
  ]);
  return null;
}
const ids = (a: unknown) => (Array.isArray(a) ? a : []).filter((x) => typeof x === 'string' && ID.test(x)).slice(0, 500) as string[];

// Placements (table `campaigns`): where and when a campaign's ads run.
async function createCampaign(request: Request, env: Env, setId: string, email: string) {
  const blocked = await writable(env, setId);
  if (blocked) return blocked;
  const b: any = await request.json().catch(() => ({}));
  const { out, error } = campaignFields(b, false);
  if (error || !out) return err(400, error || 'Invalid placement.');
  if (!datesInOrder(out.start_date, out.end_date)) return err(400, 'The end date is before the start date.');
  const add = ids(b.ads);
  if (add.length) {
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ads WHERE set_id = ? AND removed_at IS NULL AND id IN (${add.map(() => '?').join(',')})`).bind(setId, ...add).first<{ n: number }>();
    if ((n?.n || 0) !== new Set(add).size) return err(400, 'Some of those ads belong to another campaign. A placement can only use its own campaign’s ads.');
  }
  const ts = now();
  const row = await env.DB.prepare(`INSERT INTO campaigns (set_id, name, channel, status, start_date, end_date, owner_email, notes, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(setId, out.name, out.channel || 'google-display', out.status || 'planned', out.start_date ?? null, out.end_date ?? null,
      out.owner_email || email, out.notes ?? null, email, ts, ts).first<{ id: number }>();
  if (row && add.length) await setCampaignAds(env, row.id, add, [], email);
  await log(env, email, 'placement_created', setId, { name: out.name });
  return json({ id: row?.id }, 201);
}

// setId: the campaign in the path (/api/sets/<id>/placements/<n>); a placement of another campaign is not found.
async function campaignRoute(request: Request, env: Env, id: number, sub: string | undefined, who: Who, setId?: string) {
  const email = who.email;
  const c = await env.DB.prepare('SELECT * FROM campaigns WHERE id = ? AND removed_at IS NULL').bind(id).first<Record<string, any>>();
  if (!c || (setId && c.set_id !== setId)) return err(404, 'Placement not found in this campaign.');
  const m = request.method;
  if (m !== 'DELETE') { const blocked = await writable(env, c.set_id); if (blocked) return blocked; }
  if (sub === 'ads' && m === 'POST') {
    const b: any = await request.json().catch(() => ({}));
    const problem = await setCampaignAds(env, id, ids(b.add), ids(b.remove), email);
    return problem ? err(400, problem) : json({ ok: true });
  }
  if (!sub && m === 'PATCH') {
    const { out, error } = campaignFields(await request.json().catch(() => ({})), true);
    if (error || !out) return err(400, error || 'Invalid placement.');
    if (!datesInOrder('start_date' in out ? out.start_date : c.start_date, 'end_date' in out ? out.end_date : c.end_date)) return err(400, 'The end date is before the start date.');
    const keys = Object.keys(out);
    if (keys.length) await env.DB.prepare(`UPDATE campaigns SET ${keys.map((k) => k + ' = ?').join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => out[k]), now(), id).run();
    return json({ ok: true });
  }
  if (!sub && m === 'DELETE') {
    if (c.created_by !== email && !can(who, 'admin')) return err(403, 'Only the person who added this placement, or an admin, can delete it.');
    // Never erased: hidden (with its ad links) from everyone but admins, who can restore it.
    await env.DB.prepare('UPDATE campaigns SET removed_at = ?, removed_by = ? WHERE id = ?').bind(now(), email, id).run();
    await log(env, email, 'placement_deleted', c.set_id, { name: c.name, id });
    return json({ ok: true });
  }
  return err(405, 'Method not allowed');
}

async function campaignsCsv(env: Env, setId: string, who: Who) {
  const { results } = await env.DB.prepare(`SELECT c.id, c.name, c.channel, c.status, c.start_date, c.end_date, c.owner_email, c.notes,
      a.id AS ad_id, a.title AS ad_title, a.width || 'x' || a.height AS ad_size, a.format AS ad_format, x.added_by, x.added_at
    FROM campaigns c LEFT JOIN (campaign_ads x JOIN ads a ON a.id = x.ad_id AND ${visibleAds(who)}) ON x.campaign_id = c.id
    WHERE c.set_id = ? AND c.removed_at IS NULL ORDER BY c.id, a.id`).bind(setId).all();
  const cols = ['id', 'name', 'channel', 'status', 'start_date', 'end_date', 'owner_email', 'notes', 'ad_id', 'ad_title', 'ad_size', 'ad_format', 'added_by', 'added_at'];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [cols.join(','), ...(results as any[]).map((r) => cols.map((k) => esc(r[k])).join(','))].join('\r\n');
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${setId}-placements-${now().slice(0, 10)}.csv"` } });
}

// ------------------------------------------------------------------ copy edits (editors)
// The set's copy drives the ad template. The portal saves the new copy, re-renders the affected ads in the
// editor's browser (public/render.js) and uploads each new file with replaceFile().
const LIMITS: Record<string, number> = { eyebrow: 40, cta: 24, ctaShort: 14, source: 140, sourceShort: 60, longHeadline: 120 };
async function updateCopy(request: Request, env: Env, setId: string, who: Who) {
  const set = await env.DB.prepare('SELECT copy, status FROM ad_sets WHERE id = ?').bind(setId).first<{ copy: string; status: string }>();
  if (!set) return err(404, 'Campaign not found.');
  if (set.status === 'archived') return err(409, 'This campaign is archived. Restore it to make changes.');
  const cur = parse(set.copy);
  const b: any = await request.json().catch(() => ({}));
  const next = { ...cur };
  const changed: string[] = [];
  for (const [k, n] of Object.entries(LIMITS)) {
    if (!(k in b)) continue;
    const v = clip(b[k], n);
    if (!v && k !== 'longHeadline') return err(400, 'The ' + k + ' can’t be empty.');
    if (v !== cur[k]) { next[k] = v; changed.push(k); }
  }
  if (b.stat && typeof b.stat === 'object') {
    const stat = { ...(cur.stat || {}) };
    // pre (the small lead-in above the big number, e.g. "Can add") may be empty; the rest can't.
    for (const [k, n] of [['line', 50], ['pre', 16], ['big', 8], ['unit', 60], ['note', 60]] as [string, number][]) {
      if (!(k in b.stat)) continue;
      const v = clip(b.stat[k], n);
      if (!v && k !== 'pre') return err(400, 'The stat can’t be empty.');
      if (v !== stat[k]) { stat[k] = v; changed.push('stat.' + k); }
    }
    next.stat = stat;
  }
  if (Array.isArray(b.headlines)) {
    next.headlines = (cur.headlines || []).map((h: any) => {
      const e = b.headlines.find((x: any) => x && x.id === h.id);
      if (!e) return h;
      const text = 'text' in e ? clip(e.text, 60) : h.text;
      const desc = 'desc' in e ? clip(e.desc, 140) : h.desc;
      if (!text) throw new Error('A headline can’t be empty.');
      if (text !== h.text) changed.push(h.id + '.text');
      if (desc !== h.desc) changed.push(h.id + '.desc');
      return { ...h, text, desc };
    });
  }
  if (!changed.length) return json({ copy: cur, changed });
  // Keep every version (the first save also records the copy it started from) so it can be restored.
  const ts = now();
  const hasHistory = await env.DB.prepare('SELECT 1 FROM copy_versions WHERE set_id = ? LIMIT 1').bind(setId).first();
  await env.DB.batch([
    ...(hasHistory ? [] : [env.DB.prepare('INSERT INTO copy_versions (set_id, copy, changed, created_by, created_at) VALUES (?, ?, ?, ?, ?)').bind(setId, JSON.stringify(cur), '[]', 'original', ts)]),
    env.DB.prepare('INSERT INTO copy_versions (set_id, copy, changed, created_by, created_at) VALUES (?, ?, ?, ?, ?)').bind(setId, JSON.stringify(next), JSON.stringify(changed), who.email, ts),
    env.DB.prepare('UPDATE ad_sets SET copy = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(next), ts, setId),
  ]);
  await log(env, who.email, 'copy_updated', setId, { changed, before: Object.fromEntries(changed.map((k) => [k, pick(cur, k)])), after: Object.fromEntries(changed.map((k) => [k, pick(next, k)])) });
  return json({ copy: next, changed });
}
async function copyVersions(env: Env, setId: string, vid?: string) {
  if (vid) {
    const v = await env.DB.prepare('SELECT * FROM copy_versions WHERE set_id = ? AND id = ?').bind(setId, parseInt(vid, 10) || 0).first<any>();
    return v ? json({ ...v, copy: parse(v.copy), changed: parse(v.changed) }) : err(404, 'Version not found.');
  }
  const { results } = await env.DB.prepare('SELECT id, changed, created_by, created_at FROM copy_versions WHERE set_id = ? ORDER BY id DESC LIMIT 50').bind(setId).all<any>();
  return json({ versions: results.map((v) => ({ ...v, changed: parse(v.changed) })) });
}

function pick(copy: any, path: string) {
  const [a, b] = path.split('.');
  if (/^h\d+$/.test(a)) return (copy.headlines || []).find((h: any) => h.id === a)?.[b];
  return b ? copy[a]?.[b] : copy[a];
}

// A re-rendered file for an existing ad: same key, size and type; the ad goes back to "In review".
async function replaceFile(request: Request, env: Env, id: string, who: Who) {
  const ad = await findAd(env, id, who);
  if (!ad) return err(404, 'Ad not found.');
  const form = await request.formData().catch(() => null);
  const f = form?.get('file');
  if (!form || !f || typeof f === 'string') return err(400, 'No file.');
  if (f.type !== ad.content_type) return err(400, 'The new file must be a ' + ad.format + ', like the old one.');
  const bytes = new Uint8Array(await f.arrayBuffer());
  const dims = dimensions(bytes, f.type);
  if (!dims || dims.width !== ad.width || dims.height !== ad.height) return err(400, `The new file must be ${ad.width}×${ad.height}.`);
  const extra = parse(String(form.get('meta') || '{}'));
  const meta: Record<string, any> = { ...parse(ad.meta), ...pickMeta(extra), rerenderedBy: who.email, rerenderedAt: now() };
  if (meta.overrides && !Object.keys(meta.overrides).length) delete meta.overrides; // back to the shared copy
  await env.AD_ASSETS.put(ad.r2_key, bytes, { httpMetadata: { contentType: f.type }, customMetadata: { uploadedBy: who.email } });
  const posterKey = ad.kind === 'motion' ? await savePoster(env, form, ad.r2_key) : null;
  await env.DB.prepare('UPDATE ads SET bytes = ?, headline = COALESCE(?, headline), title = COALESCE(?, title), meta = ?, status = ?, poster_key = COALESCE(?, poster_key), updated_at = ? WHERE id = ?')
    .bind(bytes.length, clip(form.get('headline'), 200) || null, clip(form.get('title'), 200) || null, JSON.stringify(meta), 'in_review', posterKey, now(), id).run();
  return json({ ok: true, bytes: bytes.length });
}
// Per-ad copy overrides ("Only this ad" in the portal): text this one ad shows instead of the set's shared copy.
const OVERRIDES: Record<string, number> = { headline: 60, desc: 140, eyebrow: 40, cta: 24, source: 140, statLine: 50, statPre: 16, statBig: 8, statUnit: 60, statNote: 60 };
function pickMeta(m: any) {
  const out: Record<string, unknown> = {};
  if (typeof m.desc === 'string') out.desc = m.desc.slice(0, 300);
  if (m.overrides && typeof m.overrides === 'object') {
    const o: Record<string, string> = {};
    for (const [k, n] of Object.entries(OVERRIDES)) if (typeof m.overrides[k] === 'string' && m.overrides[k].trim()) o[k] = m.overrides[k].trim().slice(0, n);
    out.overrides = o;
  }
  for (const k of ['duration', 'frames', 'colors', 'quality']) if (typeof m[k] === 'number') out[k] = m[k];
  return out;
}

// After a batch of edits or uploads: log it and tell the reviewers.
async function logRerender(request: Request, env: Env, setId: string, who: Who, ctx: ExecutionContext) {
  const b: any = await request.json().catch(() => ({}));
  const count = Number(b.count) || 0;
  const uploaded = b.kind === 'upload';
  await log(env, who.email, uploaded ? 'ads_uploaded' : 'ads_rerendered', setId, { count, failed: Number(b.failed) || 0, changed: Array.isArray(b.changed) ? b.changed.slice(0, 40) : [] });
  // The campaign's reviewer (else every editor) is asked, in the bell and by email (src/review.ts).
  if (count) await quietly('review request', () => requestReview(env, setId, who.email, count, uploaded, count === 1 && typeof b.adId === 'string' && ID.test(b.adId) ? b.adId : null, ctx));
  return json({ ok: true });
}

// ------------------------------------------------------------------ deleted items (admins)
// "Delete" never erases anything (migration 0006): it sets removed_at. Admins list what was deleted, with archived
// campaigns, and restore items here (People → Deleted items).
async function archiveList(env: Env) {
  const [ads, files, placements, sets] = await env.DB.batch([
    env.DB.prepare(`SELECT a.id, a.set_id, s.name AS set_name, a.title, a.status, a.kind, a.width, a.height, a.r2_key, a.poster_key, a.uploaded_by,
      a.removed_at, a.removed_by, a.updated_at FROM ads a LEFT JOIN ad_sets s ON s.id = a.set_id WHERE a.removed_at IS NOT NULL ORDER BY a.removed_at DESC LIMIT 500`),
    env.DB.prepare(`SELECT f.r2_key, f.set_id, s.name AS set_name, f.name, f.content_type, f.bytes, f.uploaded_by, f.removed_at, f.removed_by
      FROM set_files f LEFT JOIN ad_sets s ON s.id = f.set_id WHERE f.removed_at IS NOT NULL ORDER BY f.removed_at DESC LIMIT 500`),
    env.DB.prepare(`SELECT c.id, c.set_id, s.name AS set_name, c.name, c.channel, c.status, c.removed_at, c.removed_by
      FROM campaigns c LEFT JOIN ad_sets s ON s.id = c.set_id WHERE c.removed_at IS NOT NULL ORDER BY c.removed_at DESC LIMIT 500`),
    env.DB.prepare(`SELECT id, name, archived_at, end_date FROM ad_sets WHERE status = 'archived' ORDER BY archived_at DESC`),
  ]);
  return json({ ads: ads.results, files: files.results, placements: placements.results, campaigns: sets.results });
}
const RESTORE: Record<string, { table: string; key: string; action: string; label: string }> = {
  ad: { table: 'ads', key: 'id', action: 'ad_restored', label: 'title' },
  file: { table: 'set_files', key: 'r2_key', action: 'file_restored', label: 'name' },
  placement: { table: 'campaigns', key: 'id', action: 'placement_restored', label: 'name' },
};
async function restore(request: Request, env: Env, who: Who) {
  const b: any = await request.json().catch(() => ({}));
  const r = RESTORE[String(b.kind)];
  if (!r || b.id === undefined || b.id === null || b.id === '') return err(400, 'Say what to restore: kind (ad, file or placement) and id.');
  const row = await env.DB.prepare(`SELECT * FROM ${r.table} WHERE ${r.key} = ? AND removed_at IS NOT NULL`).bind(b.id).first<Record<string, any>>();
  if (!row) return err(404, 'Nothing deleted with that id.');
  await env.DB.prepare(`UPDATE ${r.table} SET removed_at = NULL, removed_by = NULL WHERE ${r.key} = ?`).bind(b.id).run();
  await log(env, who.email, r.action, row.set_id, { name: row[r.label], id: b.id });
  return archiveList(env);
}

// ------------------------------------------------------------------ router
async function api(request: Request, env: Env, path: string, email: string, ctx: ExecutionContext): Promise<Response> {
  const m = request.method;
  const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  const who = await whoIs(env, email);
  const me = email;
  // Viewers: read, download, comment. Editors: everything that changes ads, copy or campaigns. Admins: people.
  const editor = (fn: () => Promise<Response>) => (can(who, 'editor') ? fn() : err(403, 'You need editor access for this. Ask an admin.'));

  // The tour (src/tour.ts): which version this person has seen. me/tour is the old tour's call, kept for open pages.
  if (seg[0] === 'tour' && seg.length === 1 && (m === 'GET' || m === 'POST')) {
    const r = m === 'GET' ? await tourGet(env.DB, email, new URL(request.url)) : await tourSave(env.DB, email, await request.json().catch(() => null) as never);
    return json(r.body, r.status);
  }
  if (seg[0] === 'me' && seg[1] === 'tour' && m === 'POST') return setTourRole(request, env, who);
  // Your own Email settings (src/mail-jobs.ts): how and how often, per kind; "asked to act" is never off.
  if (seg[0] === 'me' && seg[1] === 'email' && seg.length === 2) return emailPrefsApi(request, env, email);
  if (seg[0] === 'me') { await seen(env, email); return json({ email, role: who.role, owner: who.owner, tourRole: await tourRole(env, email), settings: await getSettings(env) }); }
  if (seg[0] === 'help' && seg[1] === 'contacts' && m === 'GET') return helpContacts(env);
  if (seg[0] === 'help' && seg[1] === 'feedback' && m === 'POST') return helpFeedback(request, env, who);
  if (seg[0] === 'users') return usersApi(request, env, who, seg[1], ctx);
  // Roles from Yondr Ops: admins only, their own session (src/ops-roles.ts).
  if (seg[0] === 'ops' && seg[1] === 'roles' && seg.length === 2) return opsRoles(request, env, who);
  if (seg[0] === 'settings' && seg.length === 1) return settingsApi(request, env, who);
  // Deleted items: admins only.
  if (seg[0] === 'archive') {
    if (!can(who, 'admin')) return err(403, 'Only admins can see and restore deleted items.');
    if (seg.length === 1 && m === 'GET') return archiveList(env);
    if (seg[1] === 'restore' && m === 'POST') return restore(request, env, who);
    return err(404, 'Not found');
  }
  if (seg[0] === 'notifications') return inbox(request, env, email, seg[1]);
  // The review queue across every campaign (editors), oldest first.
  if (seg[0] === 'review' && seg.length === 1 && m === 'GET') return reviewQueue(env, who);
  // Campaigns are /api/sets (the table's name). Placements: /api/sets/<id>/placements[/<n>] (scoped), and the older
  // /api/sets/<id>/campaigns and /api/campaigns/<n>, which keep working.
  if (seg[0] === 'sets' && seg.length === 1) return m === 'POST' ? editor(() => createSet(request, env, who)) : listSets(env, who);
  if (seg[0] === 'sets' && seg[1] && ID.test(seg[1])) {
    const sid = seg[1];
    if (seg.length === 2 && m === 'GET') return getSet(env, sid, who);
    if (seg.length === 2 && m === 'PATCH') return editor(() => updateSet(request, env, sid, who));
    if (seg[2] === 'ads' && seg.length === 3 && m === 'POST') return editor(() => upload(request, env, sid, who));
    if (seg[2] === 'copy' && seg.length === 3 && m === 'PUT') return editor(() => updateCopy(request, env, sid, who).catch((e) => err(400, e.message)));
    if (seg[2] === 'rerendered' && m === 'POST') return editor(() => logRerender(request, env, sid, who, ctx));
    if (seg[2] === 'copy' && seg[3] === 'versions' && m === 'GET') return editor(() => copyVersions(env, sid, seg[4]));
    if ((seg[2] === 'campaigns' || seg[2] === 'placements') && seg.length === 3 && m === 'POST') return editor(() => createCampaign(request, env, sid, me));
    if (seg[2] === 'placements' && seg[3]) { const n = parseInt(seg[3], 10); if (n) return editor(() => campaignRoute(request, env, n, seg[4], who, sid)); }
    if ((seg[2] === 'campaigns.csv' || seg[2] === 'placements.csv') && m === 'GET') return campaignsCsv(env, sid, who);
    if (seg[2] === 'files' && seg.length === 3 && m === 'POST') return editor(async () => (await writable(env, sid)) || uploadSetFile(request, env, sid, me));
    if (seg[2] === 'files' && seg[3] && m === 'DELETE') return editor(() => deleteSetFile(env, sid, seg.slice(3).join('/'), who));
  }
  if (seg[0] === 'ads' && seg.length === 1 && m === 'PATCH') return editor(() => bulkStatus(request, env, who, ctx));
  if (seg[0] === 'ads' && seg[1] && ID.test(seg[1])) {
    if (seg.length === 2 && m === 'PATCH') return editor(() => updateAd(request, env, seg[1], who, ctx));
    if (seg.length === 2 && m === 'DELETE') return editor(() => deleteAd(env, seg[1], who));
    if (seg[2] === 'file' && m === 'PUT') return editor(() => replaceFile(request, env, seg[1], who));
    if (seg[2] === 'review' && m === 'POST') return editor(() => review(request, env, seg[1], me, who, ctx));
    if (seg[2] === 'comments' && m === 'GET') return comments(env, seg[1], who);
    if (seg[2] === 'comments' && m === 'POST') return addComment(request, env, seg[1], who, ctx);
  }
  if ((seg[0] === 'campaigns' || seg[0] === 'placements') && seg[1]) {
    const id = parseInt(seg[1], 10);
    if (id) return editor(() => campaignRoute(request, env, id, seg[2], who));
  }
  if (seg[0] === 'downloads' && m === 'POST') return downloads(request, env, who);
  return err(404, 'Not found');
}

// The header the app sends with every API call (public/app.js api(), public/help.js). Same idea as the other portals'
// X-Yondr-Feedback / X-Yondr-Assets / X-Yondr-Ops.
const CSRF_HEADER = 'x-yondr-ads';
function csrfOk(request: Request, env: Env, url: URL): boolean {
  if (request.headers.get(CSRF_HEADER) !== '1') return false;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  if (origin === url.origin) return true;
  // Yondr Ops' role changes (src/ops-roles.ts) come from the Ops Worker with the person's own session; this path only.
  // No CORS is ever sent, so a page in a browser can't make this call.
  if (origin === OPS_ORIGIN && url.pathname === OPS_ROLES_PATH) return true;
  // Local development only (DEV_EMAIL is never set on a deployed Worker): any localhost port.
  try { return !!env.DEV_EMAIL && ['localhost', '127.0.0.1'].includes(new URL(origin).hostname); } catch { return false; }
}

// Yondr Ops' deep health check (its README "Deep health checks"): token-only, no session. One cheap read of the main
// table, timed; the answer is { ok, db_ms } and nothing else (no personal data). Without the OPS_HEALTH_TOKEN secret,
// or with a missing or wrong X-Ops-Token, it is a 401, whoever is signed in.
const OPS_HEALTH = '/api/ops/health';
async function digest(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}
/** Constant-time comparison (of SHA-256 digests, so the length of the token doesn't leak either). */
async function tokenOk(given: string, expected: string | undefined): Promise<boolean> {
  if (!expected || !given) return false;
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
async function opsHealth(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' || !(await tokenOk(request.headers.get('x-ops-token') || '', env.OPS_HEALTH_TOKEN)))
    return err(401, 'Missing or wrong X-Ops-Token.');
  try {
    const started = Date.now();
    await env.DB.prepare('SELECT 1 AS ok FROM ads LIMIT 1').first();
    return json({ ok: true, db_ms: Date.now() - started });
  } catch (e) {
    console.error('ops health', e);
    return json({ ok: false }, 503);
  }
}

async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === OPS_HEALTH) return opsHealth(request, env);
  // The Yondr home's hub API lives on the binding-only entrypoint `Hub` (below; src/hub.js), never on the public host.
  if (url.pathname.startsWith(HUB_PREFIX)) return err(404, 'Not found.');
  // One-click unsubscribe from an email (RFC 8058): no session, the signed token is the authority, and it can only turn
  // one optional kind (mentions or roundups of other updates) to Off for one person. GET just opens Email settings.
  if (url.pathname === UNSUBSCRIBE_PATH) return unsubscribe(request, env, url);
  const email = await signedInEmail(request, env);
  // The staging twin's tools (test sign-in, reset, sample data, Outbox). A plain 404 in production: see src/staging.ts.
  if (url.pathname === '/__staging' || url.pathname.startsWith('/__staging/'))
    return stagingRoute(request, env, url, email, {
      reminders: (b) => sendReminders(env, { now: b.at ? new Date(b.at) : undefined, extraDays: b.days, force: true }),
      emailRun: (b) => runMailJobs(env, (now) => sendReminders(env, { now }), b.at ? new Date(b.at) : undefined),
    });
  if (!email) {
    // Pages go to the Yondr Google sign-in and come back; API calls and files get a 401.
    if ((request.method === 'GET' || request.method === 'HEAD') && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/files/'))
      return new Response(null, { status: 302, headers: { location: loginUrl(request), 'cache-control': 'no-store' } });
    return new Response(`Sign-in required. Open ${url.origin} and sign in with your Yondr Google account.`, {
      status: 401, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  }
  // CSRF: every change through the API needs the app's own header and must come from this site (the Origin the browser
  // sends). A form or script on another site can't add the header without a CORS preflight, which this Worker never
  // answers, so it gets a 403 before anything is read or written.
  if (url.pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !csrfOk(request, env, url))
    return err(403, 'This request was blocked: it didn’t come from the ad library itself. Reload the page and try again.');
  // Reads (GET/HEAD) only read, so a passing D1 or R2 hiccup is tried again (3 tries, src/resilience.js) instead of
  // showing an error. Changes are never retried here: they run once, and the person sees the result.
  const read = request.method === 'GET' || request.method === 'HEAD';
  const once = <T>(fn: () => Promise<T>) => (read ? retry(fn, { label: `${request.method} ${url.pathname}` }) : fn());
  try {
    if (url.pathname.startsWith('/api/')) return await once(() => api(request, env, url.pathname.slice(5), email, ctx));
    if (url.pathname.startsWith('/files/')) {
      const key = decodeURIComponent(url.pathname.slice(7));
      if (!/^sets\/[a-z0-9-]+\/[a-z0-9./_-]+$/.test(key) || key.includes('..')) return new Response('Not found', { status: 404 });
      return await once(async () => file(request, env, key, await whoIs(env, email)));
    }
  } catch (e) {
    console.error(e);
    return err(500, 'Something went wrong. Please try again.');
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  // The brand fonts: only here, after the sign-in, same-origin (no CORS); never public (handbook 13 "Brand type").
  if (url.pathname.startsWith('/fonts/')) return (await serveFont(request, env, { signedIn: !!email })) || (await serveStatic('/fonts/'));
  return serveStatic(url.pathname, request);
}

// The Yondr home (overyondrdev.com) reads GET /api/hub/summary and /api/hub/search here, as the person, over a service
// binding with { entrypoint: "Hub" }. A named entrypoint is reachable only through such a binding, never from the
// internet (the default export answers 404 on /api/hub/*). Same sign-in and roles as the app; viewers see approved ads only.
export const Hub = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const identify = async (r: Request) => {
      const email = await signedInEmail(r, env);
      return email ? whoIs(env, email) : null;
    };
    return hubFetch(request, env, identify, visibleAds);
  },
};

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const res = await handle(request, env, ctx);
    // Staging only: the "STAGING · test data" ribbon on every page.
    return isStaging(env) ? withRibbon(res) : res;
  },
  // The email run ([triggers] in wrangler.toml, every 5 minutes; staging has no crons: POST /__staging/email-run and
  // /__staging/reminders): mentions that have waited 10 minutes, then, on working days 8:00–18:00 New York, daily
  // summaries and review reminders (src/mail-jobs.ts, src/review.ts).
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const now = new Date(event.scheduledTime || Date.now());
    ctx.waitUntil(runMailJobs(env, (at) => sendReminders(env, { now: at }), now)
      .then((r) => console.log('email run', JSON.stringify(r)), (e) => console.error('email run failed', e)));
  },
} satisfies ExportedHandler<Env>;
