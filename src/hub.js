// The Yondr home's hub (overyondrdev.com, overyondr-website-v1 handbook 02 "Hub API"): what the ad library tells the Dev
// Portal about one person.
//
//   GET /api/hub/summary   { portal, role, unread, counts, needs_you: [item] (≤ 10), recent: [item] (≤ 5) }
//   GET /api/hub/search?q= { results: [{ type, id, title, subtitle, url }] (≤ 8) }
//   item = { id, kind, title, url, stage, label, at, action? }
//
// Reachable ONLY through the named entrypoint `Hub` (src/index.ts exports it): Cloudflare routes the public hostname to
// the default export, so only a Worker with a service binding { entrypoint: "Hub" } can call it; the public /api/hub/*
// answers 404. The Dev Portal forwards the person's own yondr_session and nothing else, so this answers as that person:
// viewers only ever hear about approved ads (the visibleAds rule), editors see the review queue. Read only: nothing is
// marked read.
//
// Plain JS (with hub.d.ts) so the unit tests can run it in Node with a SQLite stand-in for D1.

export const HUB_PREFIX = '/api/hub/';
/** The URL without trailing slashes (a loop, not a regex: no slow backtracking on odd input). */
const noSlash = (u) => { let s = String(u); while (s.endsWith('/')) s = s.slice(0, -1); return s; };
const MAX = 10;
const base = (env) => noSlash(env.APP_URL || 'https://ads.overyondrdev.com');
const isEditor = (who) => who.role === 'editor' || who.role === 'admin';
/** The ads condition for this person: src/index.ts passes its own visibleAds (the one rule); this copy is for tests. */
export const sameAsVisibleAds = (who, a = 'a') => `${a}.removed_at IS NULL` + (isEditor(who) ? '' : ` AND ${a}.status = 'approved'`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** What needs this person (editors: campaigns with ads waiting for their review), their unread count, new campaigns. */
export async function hubSummary(env, who, visible = sameAsVisibleAds) {
  const needs = [];
  const counts = {};
  if (isEditor(who)) {
    // A campaign's ads go to its reviewer; with none (or when the reviewer is the uploader) to every editor and admin
    // (src/review.ts reviewersFor). Grouped per campaign: "Q1 Entertainment ads · 6 ads".
    const { results } = await env.DB.prepare(`SELECT s.id, s.name, s.reviewer_email, COUNT(*) AS n, MIN(a.updated_at) AS since, MAX(a.updated_at) AS latest
        FROM ads a JOIN ad_sets s ON s.id = a.set_id
       WHERE a.status = 'in_review' AND a.removed_at IS NULL AND COALESCE(s.status, 'active') != 'archived'
         AND (s.reviewer_email IS NULL OR s.reviewer_email = ?)
       GROUP BY s.id ORDER BY since LIMIT 50`).bind(who.email).all();
    counts.to_review = results.reduce((t, r) => t + r.n, 0);
    for (const r of results) needs.push({ id: r.id, kind: 'ads_review', title: r.name, url: `${base(env)}/c/${encodeURIComponent(r.id)}/ads`, stage: 'review',
      label: `Ad Library · ${plural(r.n, 'ad', 'ads')} to review`, action: 'Review', at: r.since });
  }
  const unread = await env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE email = ? AND read_at IS NULL').bind(who.email).first();
  // Recently approved ads, per campaign, that this person may see (approved is visible to everyone).
  const since = new Date(Date.now() - 21 * 864e5).toISOString();
  const { results: fresh } = await env.DB.prepare(`SELECT s.id, s.name, COUNT(*) AS n, MAX(a.updated_at) AS at FROM ads a JOIN ad_sets s ON s.id = a.set_id
     WHERE ${visible(who)} AND a.status = 'approved' AND a.updated_at >= ? AND COALESCE(s.status, 'active') != 'archived'
     GROUP BY s.id ORDER BY at DESC LIMIT 5`).bind(since).all();
  const recent = fresh.map((r) => ({ id: r.id, kind: 'ads_approved', title: r.name, url: `${base(env)}/c/${encodeURIComponent(r.id)}/ads`, stage: 'library',
    label: `Ad Library · ${plural(r.n, 'ad', 'ads')} approved`, at: r.at }));
  counts.needs_you = needs.length;
  return { portal: 'ads', role: who.role, unread: (unread && unread.n) || 0, counts, needs_you: needs.slice(0, MAX), recent };
}

/** Campaigns and ads this person may see whose name, title or headline match. ≤ 8, campaigns first. */
export async function hubSearch(env, who, q, visible = sameAsVisibleAds) {
  const text = String(q || '').trim().slice(0, 100);
  if (text.length < 2) return { results: [] };
  const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const [sets, ads] = await env.DB.batch([
    // A campaign shows only when it has at least one ad this person may see, or (editors) always.
    env.DB.prepare(`SELECT s.id, s.name, s.status, (SELECT COUNT(*) FROM ads a WHERE a.set_id = s.id AND ${visible(who)}) AS n FROM ad_sets s
       WHERE s.name LIKE ? ESCAPE '\\' ORDER BY s.updated_at DESC LIMIT 20`).bind(like),
    env.DB.prepare(`SELECT a.id, a.set_id, a.title, a.headline, a.width, a.height, a.status, s.name AS set_name FROM ads a JOIN ad_sets s ON s.id = a.set_id
       WHERE ${visible(who)} AND (a.title LIKE ?1 ESCAPE '\\' OR a.headline LIKE ?1 ESCAPE '\\') ORDER BY a.updated_at DESC LIMIT 20`).bind(like),
  ]);
  const out = [];
  for (const s of sets.results) if (isEditor(who) || s.n > 0) out.push({ type: 'campaign', id: s.id, title: s.name, url: `${base(env)}/c/${encodeURIComponent(s.id)}/ads`, subtitle: `Campaign · ${plural(s.n, 'ad', 'ads')}${s.status === 'archived' ? ' · archived' : ''}` });
  for (const a of ads.results) out.push({ type: 'ad', id: a.id, title: a.headline || a.title, url: `${base(env)}/c/${encodeURIComponent(a.set_id)}/ads#ad=${encodeURIComponent(a.id)}`, subtitle: `${a.set_name} · ${a.width}×${a.height}${a.status === 'approved' ? '' : ' · ' + a.status.replace('_', ' ')}` });
  return { results: out.slice(0, 8) };
}

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });

/**
 * The `Hub` entrypoint. `identify(request)` resolves the forwarded session to { email, role } (src/index.ts passes the
 * portal's own sign-in and roles) or null; `visible` is src/index.ts visibleAds. GET on two paths only; everything else 404.
 */
export async function hubFetch(request, env, identify, visible = sameAsVisibleAds) {
  const url = new URL(request.url);
  if (request.method !== 'GET' || !['/api/hub/summary', '/api/hub/search'].includes(url.pathname)) return answer({ error: 'Not found.' }, 404);
  try {
    const who = await identify(request).catch(() => null);
    if (!who) return answer({ error: 'Please sign in with your Yondr Google account.' }, 401);
    if (url.pathname === '/api/hub/summary') return answer(await hubSummary(env, who, visible));
    return answer(await hubSearch(env, who, url.searchParams.get('q') || '', visible));
  } catch (e) {
    console.error('hub failed', url.pathname, e && e.stack);
    return answer({ error: 'Something went wrong.' }, 500);
  }
}
