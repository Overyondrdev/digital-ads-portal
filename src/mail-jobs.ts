// Email settings per person (each chooses how and how often), @mentions, roundups, "twice a day" asks, the one-click
// unsubscribe and the scheduled email run. The rules are the platform's (handbook 06 "Emails to people" and "Email
// settings: each person chooses"; constants and pure logic in ./email-rules.js):
//   - Email settings (GET/PUT /api/me/email; the profile page /me): three choices, default first —
//       Asked to act:     right away · twice a day (9:00 and 14:00 Eastern, working days). Never off.
//       Mentioned:        right away (after 10 minutes, 3+ = one email) · hourly · daily · weekly roundup · off.
//       Everything else:  off (bell only) · daily · weekly roundup.
//     Roundups at the person's hour (8:00–18:00 Eastern, default 9:00), weekly on their day (default Monday), daily on
//     working days only unless they turn that off. D1 `email_prefs` (0009 + 0010; older rows map over, mapPrefs()).
//   - Mentions: "@dana.lee" in a comment, for people who can see the ad. Bell right away; email as the person chose.
//     "Right away" keeps the limits: at most one per ad per hour and 10 a day (the rest stay in the bell).
//   - Roundups list everything since the last one; never sent empty. A person on a roundup gets no separate emails
//     for that kind.
//   - POST /email/unsubscribe?t=… (RFC 8058 one-click, no sign-in: the signed token is the authority; it can only set
//     one optional kind to Off for one person). GET opens Email settings.
//   - runMailJobs: the cron (every 5 minutes): mentions, held asks, roundups; review reminders in working hours.

import { appUrl, emailOn, readUnsubscribeToken, sendEmail, type EmailEnv } from './email';
import { notify, type NotifyEnv } from './notify';
import { can, log, whoIs, type RoleEnv } from './roles';
import { isStaging, type StagingEnv } from './staging';
import { DEFAULT_PREFS, MENTION_DELAY_MIN, MODES, SUMMARY_HOURS, hourLabel, hourlyDue, isWorkingTime, mapPrefs, nyMidnight, parseMentions, planMentions,
  roundupDue, type EmailChoices } from './email-rules.js';

export interface MailEnv extends NotifyEnv, RoleEnv { DEFAULT_ROLE?: string }
export type Prefs = EmailChoices;
type Choice = Pick<EmailChoices, 'asks' | 'mentions' | 'other' | 'roundup_hour' | 'roundup_day' | 'workdays_only'>;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const first = (email: string) => { const n = email.split('@')[0].split(/[._-]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1); };
const ASKS_LOCKED = 'Emails that ask you to act (review these ads, changes were requested, and at most two reminders) can’t be switched off: work would wait without them.';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// What the panel shows: each choice with one line explaining it.
export const CHOICES = {
  asks: [
    { value: 'now', label: 'Email right away', help: 'As soon as someone asks you to review ads or changes are requested on yours.' },
    { value: 'twice', label: 'Email twice a day', help: 'Asks wait and come together at 9:00 and 14:00 Eastern on working days.' },
  ],
  mentions: [
    { value: 'now', label: 'Email right away', help: '10 minutes after someone @mentions you; three or more become one email.' },
    { value: 'hourly', label: 'Hourly roundup', help: 'At most one email an hour, listing the mentions since the last one.' },
    { value: 'daily', label: 'Daily roundup', help: 'One email a day at your roundup time, listing the day’s mentions.' },
    { value: 'weekly', label: 'Weekly roundup', help: 'One email a week on your roundup day and time.' },
    { value: 'off', label: 'Off (bell only)', help: 'Mentions show in the bell; no email.' },
  ],
  other: [
    { value: 'off', label: 'Off (bell only)', help: 'Approvals, comments and other updates stay in the bell.' },
    { value: 'daily', label: 'Daily roundup', help: 'One email a day at your roundup time with what’s new in your bell.' },
    { value: 'weekly', label: 'Weekly roundup', help: 'One email a week on your roundup day and time.' },
  ],
};

export async function getPrefs(env: MailEnv, email: string): Promise<Prefs> {
  const r = await env.DB.prepare('SELECT * FROM email_prefs WHERE email = ?').bind(email.toLowerCase()).first<Record<string, any>>();
  return mapPrefs(r);
}
const COLUMNS: Record<keyof Choice, string> = { asks: 'asks_mode', mentions: 'mentions_mode', other: 'other_mode', roundup_hour: 'roundup_hour', roundup_day: 'roundup_day', workdays_only: 'workdays_only' };
const dbValue = (k: keyof Choice, v: unknown) => (k === 'workdays_only' ? (v ? 1 : 0) : v);
/**
 * Save only what changed (two quick changes from the page must not overwrite each other). A new row starts from the
 * person's current choices (the defaults, or what older settings map to).
 */
async function savePrefs(env: MailEnv, email: string, change: Partial<Choice>): Promise<Prefs> {
  const who = email.toLowerCase();
  const cur = await getPrefs(env, who);
  const next = { ...cur, ...change };
  const keys = Object.keys(change) as (keyof Choice)[];
  const all = Object.keys(COLUMNS) as (keyof Choice)[];
  const set = keys.map((k) => `${COLUMNS[k]} = excluded.${COLUMNS[k]}`);
  if ('mentions' in change) set.push('mentions = excluded.mentions');   // keep the 0009 column in step
  await env.DB.prepare(`INSERT INTO email_prefs (email, ${all.map((k) => COLUMNS[k]).join(', ')}, mentions, updated_at) VALUES (?, ${all.map(() => '?').join(', ')}, ?, ?)
    ON CONFLICT(email) DO UPDATE SET ${[...set, 'updated_at = excluded.updated_at'].join(', ')}`)
    .bind(who, ...all.map((k) => dbValue(k, next[k])), next.mentions === 'off' ? 0 : 1, new Date().toISOString()).run();
  return getPrefs(env, who);
}
const describePrefs = (p: Prefs, configured: boolean, staging: boolean) => ({
  asks: p.asks, mentions: p.mentions, other: p.other,
  roundup_hour: p.roundup_hour, roundup_day: p.roundup_day, workdays_only: p.workdays_only,
  locked: { asks: ASKS_LOCKED },
  choices: CHOICES, defaults: DEFAULT_PREFS,
  roundup_hours: SUMMARY_HOURS, days: DAYS, timezone: 'Eastern (New York)',
  email: { configured, staging },
});

/** GET/PUT /api/me/email: your own Email settings (anyone signed in). */
export async function emailPrefsApi(request: Request, env: MailEnv & EmailEnv, email: string): Promise<Response> {
  const show = async (p?: Prefs) => json(describePrefs(p || await getPrefs(env, email), !!env.RESEND_API_KEY, isStaging(env)));
  if (request.method === 'GET') return show();
  if (request.method !== 'PUT') return json({ error: 'Method not allowed' }, 405);
  const b: any = await request.json().catch(() => ({}));
  const change: Partial<Choice> = {};
  if ('asks' in b) {
    if (!MODES.asks.includes(b.asks)) return json({ error: ASKS_LOCKED + ' Choose right away or twice a day.' }, 400);
    change.asks = b.asks;
  }
  if ('mentions' in b) {
    if (!MODES.mentions.includes(b.mentions)) return json({ error: 'Mentioned: right away, hourly, daily or weekly roundup, or off.' }, 400);
    change.mentions = b.mentions;
  }
  if ('other' in b) {
    if (!MODES.other.includes(b.other)) return json({ error: 'Everything else: off, daily or weekly roundup.' }, 400);
    change.other = b.other;
  }
  if ('roundup_hour' in b) {
    if (!SUMMARY_HOURS.includes(b.roundup_hour)) return json({ error: 'Roundup time: a whole hour from 8 to 18 (Eastern).' }, 400);
    change.roundup_hour = b.roundup_hour;
  }
  if ('roundup_day' in b) {
    if (!Number.isInteger(b.roundup_day) || b.roundup_day < 0 || b.roundup_day > 6) return json({ error: 'Roundup day: 0 (Sunday) to 6 (Saturday).' }, 400);
    change.roundup_day = b.roundup_day;
  }
  if ('workdays_only' in b) {
    if (typeof b.workdays_only !== 'boolean') return json({ error: 'Only on working days is on (true) or off (false).' }, 400);
    change.workdays_only = b.workdays_only;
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

/** After a comment with @mentions: the bell now; an email (or a roundup line) queued for those who haven't turned it off. */
export async function mention(env: MailEnv, people: string[], n: { actor: string; setId: string; adId: string; title: string; body: string }, ctx?: ExecutionContext) {
  if (!people.length) return;
  const text = `${first(n.actor)} mentioned you on ${n.title}: “${n.body.slice(0, 140)}${n.body.length > 140 ? '…' : ''}”`;
  await notify(env, people, { kind: 'mention', actor: n.actor, setId: n.setId, adId: n.adId, text, slack: false }, ctx);
  const now = Date.now(), ts = new Date(now).toISOString(), due = new Date(now + MENTION_DELAY_MIN * 60_000).toISOString();
  const keep: string[] = [];
  for (const p of people) if ((await getPrefs(env, p)).mentions !== 'off') keep.push(p);
  if (keep.length) await env.DB.batch(keep.map((p) => env.DB.prepare('INSERT INTO email_queue (to_email, kind, actor, set_id, ad_id, text, created_at, due_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(p, 'mention', n.actor, n.setId, n.adId, text.slice(0, 500), ts, due)));
}

type Queued = { id: number; to_email: string; kind: string; actor: string; set_id: string; ad_id: string; text: string; link: string | null; due_at: string; title: string | null; set_name: string | null };
type Env3 = MailEnv & EmailEnv & StagingEnv;

const pending = async (env: Env3, kind: string, person?: string) => (await env.DB.prepare(`SELECT q.id, q.to_email, q.kind, q.actor, q.set_id, q.ad_id, q.text, q.link, q.due_at, a.title, s.name AS set_name
    FROM email_queue q LEFT JOIN ads a ON a.id = q.ad_id LEFT JOIN ad_sets s ON s.id = q.set_id
    WHERE q.done_at IS NULL AND q.kind = ? ${person ? 'AND q.to_email = ?' : ''} ORDER BY q.to_email, q.due_at, q.id LIMIT 500`).bind(...(person ? [kind, person] : [kind])).all<Queued>()).results;
const markDone = (env: Env3, rows: Queued[], outcome: string, ts: string) => rows.length
  ? env.DB.batch(rows.map((r) => env.DB.prepare('UPDATE email_queue SET done_at = ?, outcome = ? WHERE id = ?').bind(ts, outcome, r.id))) : null;
const byPerson = (rows: Queued[]) => { const m = new Map<string, Queued[]>(); for (const r of rows) m.set(r.to_email, [...(m.get(r.to_email) || []), r]); return m; };

/** One email listing several mentions (bundle, hourly, daily or weekly roundup). */
async function mentionList(env: Env3, person: string, rows: Queued[], why: string, now: Date, subject?: string) {
  const app = appUrl(env);
  const sameSet = rows.every((r) => r.set_id === rows[0].set_id);
  const actors = [...new Set(rows.map((r) => first(r.actor)))];
  return sendEmail(env, [person], {
    kind: 'mention', item: null, actor: null,
    subject: subject || `You were mentioned ${rows.length} times in the ad library`,
    lead: `${actors.join(', ')} mentioned you in comments on these ads.`,
    items: rows.map((r) => ({ text: r.text, sub: r.set_name || r.set_id })),
    cta: 'Open the ad library', link: sameSet ? `${app}/c/${rows[0].set_id}/ads` : `${app}/`, why,
  }, now.getTime());
}

/** Mentions on "right away" (10 minutes, bundled, limits) and "hourly roundup". Daily/weekly wait for sendRoundups. */
export async function flushMentions(env: Env3, now = new Date()) {
  const out = { emailed: 0, bundled: 0, hourly: 0, toSummary: 0, off: 0 };
  const rows = await pending(env, 'mention');
  if (!rows.length) return out;
  const ts = now.toISOString();
  const on = await emailOn(env);
  const app = appUrl(env);
  for (const [person, list] of byPerson(rows)) {
    const prefs = await getPrefs(env, person);
    if (!on || prefs.mentions === 'off') {
      if (Date.parse(list[0].due_at) <= now.getTime()) { await markDone(env, list, 'off', ts); out.off += list.length; }
      continue;
    }
    if (prefs.mentions === 'daily' || prefs.mentions === 'weekly') continue;   // the roundup takes them
    if (prefs.mentions === 'hourly') {
      const last = await env.DB.prepare("SELECT MAX(created_at) AS at FROM email_log WHERE to_email = ? AND kind = 'mention' AND status IN ('sent', 'outbox')").bind(person).first<{ at: string | null }>();
      if (!hourlyDue(list[0].due_at, last?.at ?? null, now)) continue;
      const went = await mentionList(env, person, list, 'You’re getting this because you chose an hourly roundup of mentions in Email settings.', now,
        list.length === 1 ? `${first(list[0].actor)} mentioned you: ${list[0].title || 'an ad'}` : undefined);
      await markDone(env, list, went.length ? 'hourly' : 'summary', ts);
      if (went.length) out.hourly++;
      continue;
    }
    const today = await env.DB.prepare("SELECT COUNT(*) AS n FROM email_log WHERE to_email = ? AND kind = 'mention' AND status IN ('sent', 'outbox') AND created_at >= ?")
      .bind(person, nyMidnight(now)).first<{ n: number }>();
    const plan = planMentions(list, today?.n || 0, now);
    for (const group of plan.emails) {
      const one = group.length === 1 ? group[0] : null;
      const actors = [...new Set(group.map((r) => first(r.actor)))];
      const why = `You’re getting this because ${actors.join(' and ')} mentioned you in ${one ? 'a comment' : 'comments'} in the ad library.`;
      const went = one
        ? await sendEmail(env, [person], {
          kind: 'mention', item: `ad:${one.ad_id}`, replyTo: one.actor, actor: null,
          subject: `${first(one.actor)} mentioned you: ${one.title || 'an ad'}`, lead: one.text,
          cta: 'Open the ad', link: `${app}/c/${one.set_id}/ads#ad=${one.ad_id}`, why,
        }, now.getTime())
        : await mentionList(env, person, group, why, now);
      if (went.length) { await markDone(env, group, one ? 'emailed' : 'bundled', ts); if (one) out.emailed++; else out.bundled++; }
      else { await markDone(env, group, 'summary', ts); out.toSummary += group.length; }   // the hourly limit: it stays in the bell
    }
    await markDone(env, plan.toSummary, 'summary', ts);
    out.toSummary += plan.toSummary.length;
  }
  return out;
}

// ------------------------------------------------------------------ asks "twice a day"

/** At 9:00 and 14:00 Eastern on working days: the held asks, one email per person. */
export async function flushAsks(env: Env3, now = new Date()) {
  const out = { sent: 0 };
  const rows = (await pending(env, 'ask')).filter((r) => Date.parse(r.due_at) <= now.getTime());
  if (!rows.length) return out;
  const ts = now.toISOString();
  const app = appUrl(env);
  for (const [person, list] of byPerson(rows)) {
    const links = [...new Set(list.map((r) => r.link).filter(Boolean))];
    const went = await sendEmail(env, [person], {
      kind: 'asks_digest', actionNeeded: true, actor: null, item: null,
      subject: list.length === 1 ? list[0].text : `${list.length} things need you in the ad library`,
      lead: list.length === 1 ? 'This is waiting for you in the ad library.' : 'These are waiting for you in the ad library.',
      items: list.map((r) => ({ text: r.text })),
      cta: links.length === 1 && /\/review/.test(links[0]!) ? 'Open the review queue' : 'Open the ad library', link: links.length === 1 ? links[0]! : `${app}/review`,
      why: 'You’re getting this because you chose to get emails that ask you to act twice a day (9:00 and 14:00 Eastern) in Email settings.',
    }, now.getTime());
    await markDone(env, list, went.length ? 'emailed' : 'off', ts);
    if (went.length) out.sent++;
  }
  return out;
}

// ------------------------------------------------------------------ roundups (daily / weekly)

const ASK_OR_MENTION = ['review_needed', 'changes_requested', 'review_reminder', 'mention'];

export async function sendRoundups(env: Env3, now = new Date()) {
  const out = { mentions: 0, other: 0, empty: 0 };
  if (!(await emailOn(env))) return out;
  const { results } = await env.DB.prepare(`SELECT * FROM email_prefs WHERE mentions_mode IN ('daily', 'weekly') OR other_mode IN ('daily', 'weekly')
    OR (other_mode IS NULL AND summary_hour IS NOT NULL)`).all<Record<string, any>>();
  const ts = now.toISOString(), app = appUrl(env);
  for (const row of results) {
    const email = String(row.email);
    const p = mapPrefs(row);
    const when = (mode: string) => mode === 'weekly' ? `a weekly roundup on ${DAYS[p.roundup_day]}s at ${hourLabel(p.roundup_hour)}` : `a daily roundup at ${hourLabel(p.roundup_hour)}`;
    if (roundupDue(p.mentions, p, p.last_mentions_roundup_at, now)) {
      await env.DB.prepare('UPDATE email_prefs SET last_mentions_roundup_at = ? WHERE email = ?').bind(ts, email).run();
      const list = await pending(env, 'mention', email);
      if (!list.length) out.empty++;
      else {
        const went = await mentionList(env, email, list, `You’re getting this because you chose ${when(p.mentions)} (Eastern) of mentions in Email settings.`, now,
          `Your mentions: ${list.length === 1 ? '1 mention' : list.length + ' mentions'}`);
        await markDone(env, list, went.length ? 'roundup' : 'summary', ts);
        if (went.length) out.mentions++;
      }
    }
    if (roundupDue(p.other, p, p.last_other_roundup_at, now)) {
      const since = p.last_other_roundup_at || new Date(now.getTime() - (p.other === 'weekly' ? 7 : 1) * 86_400_000).toISOString();
      const notes = (await env.DB.prepare(`SELECT n.text, n.kind, s.name AS set_name FROM notifications n LEFT JOIN ad_sets s ON s.id = n.set_id
        WHERE n.email = ? AND n.read_at IS NULL AND n.created_at > ? AND n.kind NOT IN (${ASK_OR_MENTION.map(() => '?').join(',')}) ORDER BY n.id DESC LIMIT 50`)
        .bind(email, since, ...ASK_OR_MENTION).all<any>()).results;
      await env.DB.prepare('UPDATE email_prefs SET last_other_roundup_at = ?, last_summary_at = ? WHERE email = ?').bind(ts, ts, email).run();
      if (!notes.length) { out.empty++; continue; }   // empty roundups are never sent
      const went = await sendEmail(env, [email], {
        kind: 'summary', actor: null,
        subject: `Your ad library ${p.other === 'weekly' ? 'week' : 'day'}: ${notes.length === 1 ? '1 update' : notes.length + ' updates'}`,
        lead: `What happened in the ad library since your last roundup. ${notes.length === 1 ? 'It is' : 'They are'} in the bell too.`,
        items: notes.map((n: any) => ({ text: n.text, sub: n.set_name || undefined })),
        cta: 'Open the ad library', link: `${app}/`,
        why: `You’re getting this because you chose ${when(p.other)} (Eastern) of updates in Email settings.`,
      }, now.getTime());
      if (went.length) out.other++;
    }
  }
  return out;
}

// ------------------------------------------------------------------ one-click unsubscribe (no sign-in)

const page = (title: string, body: string, status = 200) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="font-family:Arial,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#1C300B"><h1 style="font-size:22px">${title}</h1>${body}</body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

/** POST /email/unsubscribe?t=… (one click, from the mail app); GET opens Email settings. */
export async function unsubscribe(request: Request, env: Env3, url: URL): Promise<Response> {
  const settings = `${appUrl(env)}/me`;
  if (request.method === 'GET' || request.method === 'HEAD') return new Response(null, { status: 302, headers: { location: '/me', 'cache-control': 'no-store' } });
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const who = await readUnsubscribeToken(env, url.searchParams.get('t') || '');
  if (!who) return page('This link doesn’t work any more', `<p>Open <a href="${settings}">Email settings</a> in the ad library to change which emails you get.</p>`, 400);
  const change: Partial<Choice> = who.kind === 'mention' ? { mentions: 'off' } : { other: 'off' };
  await savePrefs(env, who.email, change);
  await log(env, who.email, 'email_settings_changed', null, { via: 'one-click unsubscribe', ...change });
  const what = who.kind === 'mention' ? 'mention emails' : 'roundups of other updates';
  return page('Done', `<p>You won’t get ${what} from the Yondr ad library any more; they stay in the bell. Emails that ask you to act still come. Change it any time in <a href="${settings}">Email settings</a>.</p>`);
}

// ------------------------------------------------------------------ the scheduled run

/** Every 5 minutes: mentions, held asks and roundups; review reminders on working days, 8:00–18:00 New York. */
export async function runMailJobs(env: Env3, reminders: (now: Date) => Promise<unknown>, now = new Date()) {
  const mentions = await flushMentions(env, now);
  const asks = await flushAsks(env, now);
  const roundups = await sendRoundups(env, now);
  if (!isWorkingTime(now)) return { mentions, asks, roundups, working: false };
  return { mentions, asks, roundups, working: true, reminders: await reminders(now) };
}
