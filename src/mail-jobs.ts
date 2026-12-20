// Email settings per person, @mentions, the daily summary, the one-click unsubscribe and the scheduled email run.
// The rules are the platform's (handbook 06 "Emails to people"; constants and pure logic in ./email-rules.js):
//   - Email settings (GET/PUT /api/me/email): Mentions (on by default), Daily summary (off by default, or an hour
//     8:00–17:00 New York time), Asked to act (always on, locked: work would wait without it). D1 `email_prefs` (0009).
//   - Mentions: "@dana.lee" in a comment, for people who can see the ad. Bell right away; email after 10 minutes, three
//     or more pending = one email, at most 10 mention emails a day (the rest stay in the bell and the summary).
//   - Daily summary: the person's unread bell notes since the last one, on working days at their hour. Empty = not sent.
//   - POST /email/unsubscribe?t=… (RFC 8058 one-click, no sign-in: the signed token is the authority; it can only turn
//     one optional kind off for one person). GET opens Email settings.
//   - runMailJobs: the cron (every 5 minutes): mentions due, summaries due, review reminders (src/review.ts).

import { appUrl, emailOn, readUnsubscribeToken, sendEmail, type EmailEnv } from './email';
import { notify, type NotifyEnv } from './notify';
import { can, log, whoIs, type RoleEnv } from './roles';
import { isStaging, type StagingEnv } from './staging';
import { MENTION_DELAY_MIN, SUMMARY_HOURS, hourLabel, isWorkingTime, nyMidnight, parseMentions, planMentions, summaryDue } from './email-rules.js';

export interface MailEnv extends NotifyEnv, RoleEnv { DEFAULT_ROLE?: string }
export interface Prefs { mentions: boolean; summary_hour: number | null; last_summary_at: string | null }

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const first = (email: string) => { const n = email.split('@')[0].split(/[._-]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1); };
const ASKS_LOCKED = 'Emails that ask you to act (review these ads, changes were requested, and at most two reminders) can’t be switched off: work would wait without them.';

export async function getPrefs(env: MailEnv, email: string): Promise<Prefs> {
  const r = await env.DB.prepare('SELECT mentions, summary_hour, last_summary_at FROM email_prefs WHERE email = ?').bind(email.toLowerCase())
    .first<{ mentions: number; summary_hour: number | null; last_summary_at: string | null }>();
  return { mentions: r ? r.mentions !== 0 : true, summary_hour: r && r.summary_hour !== null ? Number(r.summary_hour) : null, last_summary_at: r?.last_summary_at ?? null };
}
async function savePrefs(env: MailEnv, email: string, p: Partial<Prefs>) {
  const cur = await getPrefs(env, email);
  const next = { ...cur, ...p };
  await env.DB.prepare(`INSERT INTO email_prefs (email, mentions, summary_hour, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET mentions = excluded.mentions, summary_hour = excluded.summary_hour, updated_at = excluded.updated_at`)
    .bind(email.toLowerCase(), next.mentions ? 1 : 0, next.summary_hour, new Date().toISOString()).run();
  return next;
}
const describePrefs = (p: Prefs, configured: boolean, staging: boolean) => ({
  mentions: p.mentions, summary_hour: p.summary_hour,
  asks: { on: true, locked: true, reason: ASKS_LOCKED },
  summary_hours: SUMMARY_HOURS, timezone: 'Eastern (New York)',
  email: { configured, staging },
});

/** GET/PUT /api/me/email: your own Email settings (anyone signed in). */
export async function emailPrefsApi(request: Request, env: MailEnv & EmailEnv, email: string): Promise<Response> {
  const show = async (p?: Prefs) => json(describePrefs(p || await getPrefs(env, email), !!env.RESEND_API_KEY, isStaging(env)));
  if (request.method === 'GET') return show();
  if (request.method !== 'PUT') return json({ error: 'Method not allowed' }, 405);
  const b: any = await request.json().catch(() => ({}));
  const change: Partial<Prefs> = {};
  if ('asks' in b && b.asks !== true) return json({ error: ASKS_LOCKED }, 400);
  if ('mentions' in b) {
    if (typeof b.mentions !== 'boolean') return json({ error: 'Mentions is on (true) or off (false).' }, 400);
    change.mentions = b.mentions;
  }
  if ('summary_hour' in b) {
    if (b.summary_hour !== null && !SUMMARY_HOURS.includes(b.summary_hour)) return json({ error: 'Daily summary: off, or a whole hour from 8 to 17 (Eastern).' }, 400);
    change.summary_hour = b.summary_hour;
  }
  if (!Object.keys(change).length) return json({ error: 'Nothing to change.' }, 400);
  const next = await savePrefs(env, email, change);
  await log(env, email, 'email_settings_changed', null, change);
  return show(next);
}

// ------------------------------------------------------------------ mentions

/** The people @mentioned in a comment on this ad who can see it (anyone for approved ads, else editors and admins). */
export async function mentionedPeople(env: MailEnv, body: string, ad: { status: string }, actor: string): Promise<string[]> {
  const domains = (env.ALLOWED_EMAIL_DOMAINS || 'overyondr.com').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  const named = parseMentions(body, domains).filter((e) => e !== actor.toLowerCase());
  if (!named.length) return [];
  const { results } = await env.DB.prepare(`SELECT email FROM users WHERE email IN (${named.map(() => '?').join(',')})`).bind(...named).all<{ email: string }>();
  const known = new Set(results.map((r) => r.email.toLowerCase()));
  const owners = (env.OWNER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const out: string[] = [];
  for (const e of named) {
    if (!known.has(e) && !owners.includes(e)) continue;
    if (ad.status !== 'approved' && !can(await whoIs(env, e), 'editor')) continue;   // viewers only see approved ads
    out.push(e);
  }
  return out;
}

/** After a comment with @mentions: the bell now, the email queued (10 minutes) for those who keep mentions on. */
export async function mention(env: MailEnv, people: string[], n: { actor: string; setId: string; adId: string; title: string; body: string }, ctx?: ExecutionContext) {
  if (!people.length) return;
  const text = `${first(n.actor)} mentioned you on ${n.title}: “${n.body.slice(0, 140)}${n.body.length > 140 ? '…' : ''}”`;
  await notify(env, people, { kind: 'mention', actor: n.actor, setId: n.setId, adId: n.adId, text, slack: false }, ctx);
  const now = Date.now(), ts = new Date(now).toISOString(), due = new Date(now + MENTION_DELAY_MIN * 60_000).toISOString();
  const keep: string[] = [];
  for (const p of people) if ((await getPrefs(env, p)).mentions) keep.push(p);
  if (keep.length) await env.DB.batch(keep.map((p) => env.DB.prepare('INSERT INTO email_queue (to_email, kind, actor, set_id, ad_id, text, created_at, due_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(p, 'mention', n.actor, n.setId, n.adId, text.slice(0, 500), ts, due)));
}

type Queued = { id: number; to_email: string; actor: string; set_id: string; ad_id: string; text: string; due_at: string; title: string | null; set_name: string | null };

/** Send the mention emails that are due. */
export async function flushMentions(env: MailEnv & EmailEnv & StagingEnv, now = new Date()) {
  const { results } = await env.DB.prepare(`SELECT q.id, q.to_email, q.actor, q.set_id, q.ad_id, q.text, q.due_at, a.title, s.name AS set_name
    FROM email_queue q LEFT JOIN ads a ON a.id = q.ad_id LEFT JOIN ad_sets s ON s.id = q.set_id
    WHERE q.done_at IS NULL ORDER BY q.to_email, q.due_at, q.id LIMIT 500`).all<Queued>();
  const out = { emailed: 0, bundled: 0, toSummary: 0, off: 0 };
  if (!results.length) return out;
  const ts = now.toISOString();
  const mark = (rows: Queued[], outcome: string) => rows.length ? env.DB.batch(rows.map((r) => env.DB.prepare('UPDATE email_queue SET done_at = ?, outcome = ? WHERE id = ?').bind(ts, outcome, r.id))) : null;
  const on = await emailOn(env);
  const byPerson = new Map<string, Queued[]>();
  for (const r of results) byPerson.set(r.to_email, [...(byPerson.get(r.to_email) || []), r]);
  const app = appUrl(env);
  for (const [person, rows] of byPerson) {
    if (!on || !(await getPrefs(env, person)).mentions) {
      if (Date.parse(rows[0].due_at) <= now.getTime()) { await mark(rows, 'off'); out.off += rows.length; }
      continue;
    }
    const today = await env.DB.prepare("SELECT COUNT(*) AS n FROM email_log WHERE to_email = ? AND kind = 'mention' AND status IN ('sent', 'outbox') AND created_at >= ?")
      .bind(person, nyMidnight(now)).first<{ n: number }>();
    const plan = planMentions(rows, today?.n || 0, now);
    for (const group of plan.emails) {
      const one = group.length === 1 ? group[0] : null;
      const sameSet = group.every((r) => r.set_id === group[0].set_id);
      const link = one ? `${app}/c/${one.set_id}/ads#ad=${one.ad_id}` : sameSet ? `${app}/c/${group[0].set_id}/ads` : `${app}/`;
      const actors = [...new Set(group.map((r) => first(r.actor)))];
      const went = await sendEmail(env, [person], {
        kind: 'mention', item: one ? `ad:${one.ad_id}` : null, replyTo: one ? one.actor : null, actor: null,
        subject: one ? `${first(one.actor)} mentioned you: ${one.title || 'an ad'}` : `You were mentioned ${group.length} times in the ad library`,
        lead: one ? one.text : `${actors.join(', ')} mentioned you in comments on these ads.`,
        items: one ? undefined : group.map((r) => ({ text: r.text, sub: r.set_name || r.set_id })),
        cta: one ? 'Open the ad' : 'Open the ad library', link,
        why: `You’re getting this because ${actors.join(' and ')} mentioned you in ${one ? 'a comment' : 'comments'} in the ad library.`,
      }, now.getTime());
      if (went.length) { await mark(group, one ? 'emailed' : 'bundled'); if (one) out.emailed++; else out.bundled++; }
      else { await mark(group, 'summary'); out.toSummary += group.length; }   // the hourly limit: it stays in the bell
    }
    await mark(plan.toSummary, 'summary');
    out.toSummary += plan.toSummary.length;
  }
  return out;
}

// ------------------------------------------------------------------ the daily summary

export async function sendSummaries(env: MailEnv & EmailEnv & StagingEnv, now = new Date()) {
  const out = { sent: 0, empty: 0 };
  if (!(await emailOn(env))) return out;
  const { results } = await env.DB.prepare('SELECT email, mentions, summary_hour, last_summary_at FROM email_prefs WHERE summary_hour IS NOT NULL').all<any>();
  const app = appUrl(env);
  for (const p of results) {
    if (!summaryDue({ summary_hour: p.summary_hour, last_summary_at: p.last_summary_at }, now)) continue;
    const since = p.last_summary_at || new Date(now.getTime() - 86_400_000).toISOString();
    const notes = (await env.DB.prepare(`SELECT n.text, n.kind, s.name AS set_name FROM notifications n LEFT JOIN ad_sets s ON s.id = n.set_id
      WHERE n.email = ? AND n.read_at IS NULL AND n.created_at > ? ORDER BY n.id DESC LIMIT 50`).bind(p.email, since).all<any>()).results;
    await env.DB.prepare('UPDATE email_prefs SET last_summary_at = ? WHERE email = ?').bind(now.toISOString(), p.email).run();
    if (!notes.length) { out.empty++; continue; }   // empty summaries are never sent
    const went = await sendEmail(env, [p.email], {
      kind: 'summary', actor: null,
      subject: `Your ad library summary: ${notes.length === 1 ? '1 update' : notes.length + ' updates'}`,
      lead: `What happened in the ad library since your last summary. ${notes.length === 1 ? 'It is' : 'They are'} in the bell too.`,
      items: notes.map((n: any) => ({ text: n.text, sub: n.set_name || undefined })),
      cta: 'Open the ad library', link: `${app}/`,
      why: `You’re getting this because you chose a daily summary at ${hourLabel(p.summary_hour)} (Eastern) in Email settings.`,
    }, now.getTime());
    if (went.length) out.sent++;
  }
  return out;
}

// ------------------------------------------------------------------ one-click unsubscribe (no sign-in)

const page = (title: string, body: string, status = 200) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="font-family:Arial,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#1C300B"><h1 style="font-size:22px">${title}</h1>${body}</body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

/** POST /email/unsubscribe?t=… (one click, from the mail app); GET opens Email settings. */
export async function unsubscribe(request: Request, env: MailEnv & EmailEnv & StagingEnv, url: URL): Promise<Response> {
  const settings = `${appUrl(env)}/?settings=email`;
  if (request.method === 'GET' || request.method === 'HEAD') return new Response(null, { status: 302, headers: { location: '/?settings=email', 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const who = await readUnsubscribeToken(env, url.searchParams.get('t') || '');
  if (!who) return page('This link doesn’t work any more', `<p>Open <a href="${settings}">Email settings</a> in the ad library to change which emails you get.</p>`, 400);
  await savePrefs(env, who.email, who.kind === 'mention' ? { mentions: false } : { summary_hour: null });
  await log(env, who.email, 'email_settings_changed', null, { via: 'one-click unsubscribe', [who.kind === 'mention' ? 'mentions' : 'summary_hour']: who.kind === 'mention' ? false : null });
  const what = who.kind === 'mention' ? 'mention emails' : 'the daily summary';
  return page('Done', `<p>You won’t get ${what} from the Yondr ad library any more. Emails that ask you to act still come. Change it any time in <a href="${settings}">Email settings</a>.</p>`);
}

// ------------------------------------------------------------------ the scheduled run

/** Every 5 minutes: mentions due (any time), then summaries and reminders (working days, 8:00–18:00 New York). */
export async function runMailJobs(env: MailEnv & EmailEnv & StagingEnv, reminders: (now: Date) => Promise<unknown>, now = new Date()) {
  const mentions = await flushMentions(env, now);
  if (!isWorkingTime(now)) return { mentions, working: false };
  return { mentions, working: true, summaries: await sendSummaries(env, now), reminders: await reminders(now) };
}

