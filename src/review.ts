// The review flow: who is asked to review, who hears the outcome, the reminders and the cross-campaign review queue.
// Rules (README "Review flow"; process settings in src/settings.ts; email follows the platform's rule, handbook 06
// "Emails to people", via src/email-rules.js):
//   - Review requested (uploads, re-renders): the campaign's reviewer (ad_sets.reviewer_email, migration 0007), or
//     every editor and admin when it has none or the reviewer made the ads themselves. Bell + email right away (an ask:
//     can't be switched off). One email per campaign per person per hour: later uploads in that hour are in the bell
//     and the review queue.
//   - Needs changes / thumbs-down: the bell as before (editors and the ad's authors); email to the authors (an ask:
//     "changes requested").
//   - Approved: the authors, bell only (plus their daily summary, if they chose one). Never Slack.
//   - Reminders (cron, working days 8:00–18:00 New York; staging: POST /__staging/reminders): at most two per ask,
//     after 2 and 5 working days. After the second the ad shows as overdue in the review queue and the person who asked
//     gets one bell note. A new version of the ad (re-render, replaced file, status back to in review) is a new ask.
//   - GET /api/review (editors): every ad in review in campaigns that aren't archived, oldest first.

import { editors, notify, type NotifyEnv } from './notify';
import { appUrl } from './email';
import { isOverdue, isWorkingTime, reminderDue, workingDaysSince, REMINDER_AFTER } from './email-rules.js';
import { authors, getSettings } from './settings';
import { can, type Who } from './roles';

export interface ReviewEnv extends NotifyEnv { OWNER_EMAILS?: string; DEFAULT_ROLE?: string }

const first = (email: string) => { const n = email.split('@')[0].split(/[._-]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1); };
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const days = (iso: string, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));

/** Who reviews this campaign: its reviewer, else every editor and admin (also when the reviewer is the one asking). */
export async function reviewersFor(env: ReviewEnv, setId: string, actor?: string): Promise<{ to: string[]; reviewer: string | null }> {
  const s = await env.DB.prepare('SELECT reviewer_email FROM ad_sets WHERE id = ?').bind(setId).first<{ reviewer_email: string | null }>();
  const r = s?.reviewer_email || null;
  if (r && r !== actor) return { to: [r], reviewer: r };
  return { to: await editors(env), reviewer: r };
}

/** After uploads or re-renders: ask for a review. */
export async function requestReview(env: ReviewEnv, setId: string, actor: string, count: number, uploaded: boolean, adId: string | null, ctx?: ExecutionContext) {
  const { to, reviewer } = await reviewersFor(env, setId, actor);
  const set = await env.DB.prepare('SELECT name FROM ad_sets WHERE id = ?').bind(setId).first<{ name: string }>();
  const what = count === 1 ? 'an ad' : count + ' ads';
  const text = `${first(actor)} ${uploaded ? 'uploaded' : 'updated'} ${what}; ${count === 1 ? 'it needs' : 'they need'} review.`;
  await notify(env, to, { kind: 'review_needed', actor, setId, adId, text }, ctx, {
    to, kind: 'review_needed', actionNeeded: true, replyTo: actor, actor, item: `review:${setId}`,
    why: reviewer && reviewer !== actor
      ? `You’re getting this because ${first(actor)} asked you, as the reviewer of ${set?.name || setId}, to review ${count === 1 ? 'it' : 'them'}.`
      : `You’re getting this because you’re an editor and ${set?.name || setId} has no other reviewer, so every editor is asked.`,
    subject: `${count === 1 ? 'An ad needs' : count + ' ads need'} your review: ${set?.name || setId}`,
    lead: `${first(actor)} ${uploaded ? 'uploaded' : 'updated'} ${what} in ${set?.name || setId}. Please approve ${count === 1 ? 'it' : 'them'} or ask for changes: viewers only see approved ads.`,
    cta: 'Open the review queue', link: `${appUrl(env)}/review?campaign=${encodeURIComponent(setId)}`,
  });
}

/** Status changes from a review: tell the authors (and, for needs changes, the editors' bell as before). */
export async function reviewOutcome(env: ReviewEnv, ids: string[], status: 'approved' | 'needs_changes', who: Who, ctx?: ExecutionContext) {
  if (!ids.length) return;
  const { results } = await env.DB.prepare(`SELECT a.id, a.set_id, a.title, a.width, a.height, a.uploaded_by, a.meta, s.name AS set_name
    FROM ads a LEFT JOIN ad_sets s ON s.id = a.set_id WHERE a.id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<any>();
  if (!results.length) return;
  const approved = status === 'approved';
  // One message per author, about their ads only.
  const byAuthor = new Map<string, any[]>();
  for (const a of results) for (const p of authors(a)) if (p !== who.email) byAuthor.set(p, [...(byAuthor.get(p) || []), a]);
  const kind = approved ? 'approved' : 'changes_requested';
  if (!approved) {
    // The bell as before December 2026: every editor and admin plus the authors, one note for the whole change.
    const one = results.length === 1 ? results[0] : null;
    await notify(env, [...(await editors(env)), ...results.flatMap((a) => authors(a))].filter((e) => !byAuthor.has(e)),
      { kind, actor: who.email, setId: results[0].set_id, adId: one ? one.id : null, text: `${first(who.email)} asked for changes on ${one ? one.title : results.length + ' ads'}.` }, ctx);
  }
  for (const [person, ads] of byAuthor) {
    const one = ads.length === 1 ? ads[0] : null;
    const setId = ads[0].set_id, sameSet = ads.every((a) => a.set_id === setId);
    const text = approved
      ? `${first(who.email)} approved ${one ? one.title : ads.length + ' of your ads'}. Viewers can now see ${one ? 'it' : 'them'}.`
      : `${first(who.email)} asked for changes on ${one ? one.title : ads.length + ' of your ads'}.`;
    const link = sameSet ? `${appUrl(env)}/c/${setId}/ads${one ? '#ad=' + one.id : ''}` : `${appUrl(env)}/`;
    const note = { kind, actor: who.email, setId: sameSet ? setId : null, adId: one ? one.id : null, text, slack: approved ? false : undefined };
    // Approved is news, not an ask: the bell only (and the person's daily summary). Changes requested is an ask: email.
    if (approved) { await notify(env, [person], note, ctx); continue; }
    await notify(env, [person], note, ctx, {
      to: [person], kind, actionNeeded: true, replyTo: who.email, actor: who.email, item: sameSet ? `changes:${setId}` : null,
      subject: `Changes requested: ${one ? one.title : ads.length + ' ads'}`,
      lead: `${first(who.email)} asked for changes on ${one ? 'your ad' : ads.length + ' of your ads'}. Their note, if they left one, is in the ad’s comments.`,
      items: ads.map((a) => ({ text: a.title, sub: `${a.width}×${a.height} · ${a.set_name || a.set_id}` })),
      cta: 'Open the ads', link,
      why: `You’re getting this because you uploaded or last edited ${one ? 'this ad' : 'these ads'} and ${first(who.email)} asked for changes.`,
    });
  }
}

/**
 * Review reminders: at most two per ask (an ad in review, per reviewer, per version), after 2 and 5 working days, then
 * overdue + one bell note to whoever asked. Only on working days, 8:00–18:00 New York (`force` skips that check: the
 * staging tool). `extraDays` pretends that many more working days have passed (staging and tests). One message per
 * person per run, listing their ads. Returns what was sent.
 */
export async function sendReminders(env: ReviewEnv, opts: { now?: Date; extraDays?: number; force?: boolean } = {}) {
  const now = opts.now || new Date(), extra = opts.extraDays || 0;
  if (!opts.force && !isWorkingTime(now)) return { reminded: 0, waiting: 0, outside_working_hours: true };
  const { results } = await env.DB.prepare(`SELECT a.id, a.set_id, a.title, a.updated_at, a.uploaded_by, a.meta, s.name AS set_name, s.reviewer_email
    FROM ads a JOIN ad_sets s ON s.id = a.set_id
    WHERE a.status = 'in_review' AND a.removed_at IS NULL AND COALESCE(s.status, 'active') != 'archived' ORDER BY a.updated_at LIMIT 1000`).all<any>();
  const ads = results.map((a) => ({ ...a, wd: workingDaysSince(a.updated_at, now) + extra })).filter((a) => a.wd >= REMINDER_AFTER[0]);
  if (!ads.length) return { reminded: 0, waiting: 0, overdue: 0 };
  // What has been sent for these asks already (one query).
  const sentRows = (await env.DB.prepare(`SELECT r.ad_id, r.email, r.sent, r.overdue_noted_at FROM review_reminders r JOIN ads a ON a.id = r.ad_id AND a.updated_at = r.asked_at
    WHERE a.status = 'in_review'`).all<{ ad_id: string; email: string; sent: number; overdue_noted_at: string | null }>()).results;
  const sent = new Map(sentRows.map((r) => [`${r.ad_id}|${r.email}`, r.sent]));
  const noted = new Set(sentRows.filter((r) => r.overdue_noted_at).map((r) => r.ad_id));
  const everyone = await editors(env);
  const per = new Map<string, { ad: any; k: number }[]>();
  for (const a of ads) {
    const made = authors(a);
    const to = a.reviewer_email && !made.includes(a.reviewer_email) ? [a.reviewer_email] : everyone.filter((e) => !made.includes(e));
    for (const p of to) {
      const k = reminderDue(a.wd, sent.get(`${a.id}|${p}`) || 0);
      if (k) per.set(p, [...(per.get(p) || []), { ad: a, k }]);
    }
  }
  const ts = now.toISOString();
  let reminded = 0;
  for (const [person, list] of per) {
    const last = list.every((x) => x.k === REMINDER_AFTER.length);
    const total = list.length;
    const camps = [...new Set(list.map((x) => x.ad.set_name || x.ad.set_id))];
    const text = `Reminder: ${total === 1 ? `${list[0].ad.title} is` : total + ' ads are'} waiting for your review (${camps.join(', ')}).`;
    await notify(env, [person], { kind: 'review_reminder', actor: 'ad-library', text, slack: false }, undefined, {
      to: [person], kind: 'review_reminder', actionNeeded: true, actor: null,
      subject: `Reminder: ${total === 1 ? `review ${list[0].ad.title}` : `review ${total} ads`}`,
      lead: `${total === 1 ? 'This ad has' : 'These ads have'} been waiting for your review. Viewers only see approved ads, so they can’t use ${total === 1 ? 'it' : 'them'} yet.`,
      items: list.map((x) => ({ text: x.ad.title, sub: `${x.ad.set_name || x.ad.set_id} · waiting ${x.ad.wd} working days` })),
      cta: 'Open the review queue', link: `${appUrl(env)}/review`,
      why: `You’re getting this because ${total === 1 ? 'this ad is' : 'these ads are'} waiting for your review. ${last ? 'This is the last reminder.' : `You get at most ${REMINDER_AFTER.length} reminders per ad.`}`,
    });
    await env.DB.batch(list.map((x) => env.DB.prepare(`INSERT INTO review_reminders (ad_id, email, asked_at, sent, last_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(ad_id, email, asked_at) DO UPDATE SET sent = excluded.sent, last_at = excluded.last_at`).bind(x.ad.id, person, x.ad.updated_at, x.k, ts)));
    reminded++;
  }
  // Overdue: the second reminder has gone. The person who asked (the ad's authors) gets one bell note.
  let overdue = 0;
  for (const a of ads) {
    if (!isOverdue(a.wd) || noted.has(a.id)) continue;
    const r = await env.DB.prepare('SELECT 1 FROM review_reminders WHERE ad_id = ? AND asked_at = ? AND sent >= ? LIMIT 1').bind(a.id, a.updated_at, REMINDER_AFTER.length).first();
    if (!r) continue;
    await notify(env, authors(a), { kind: 'review_overdue', actor: 'ad-library', setId: a.set_id, adId: a.id, slack: false,
      text: `${a.title} is overdue: it has waited ${a.wd} working days for review and the reviewer has been reminded twice.` });
    await env.DB.prepare('UPDATE review_reminders SET overdue_noted_at = ? WHERE ad_id = ? AND asked_at = ?').bind(ts, a.id, a.updated_at).run();
    overdue++;
  }
  return { reminded, waiting: ads.length, overdue };
}

/** GET /api/review: the cross-campaign review queue (editors), oldest first. */
export async function reviewQueue(env: ReviewEnv, who: Who) {
  if (!can(who, 'editor')) return json({ error: 'You need editor access for this. Ask an admin.' }, 403);
  const { results } = await env.DB.prepare(`SELECT a.id, a.set_id, s.name AS set_name, s.reviewer_email, a.title, a.headline, a.variant, a.kind, a.format, a.width, a.height,
      a.bytes, a.r2_key, a.poster_key, a.uploaded_by, a.meta, a.updated_at, a.created_at
    FROM ads a JOIN ad_sets s ON s.id = a.set_id
    WHERE a.status = 'in_review' AND a.removed_at IS NULL AND COALESCE(s.status, 'active') != 'archived'
    ORDER BY a.updated_at, a.id LIMIT 1000`).all<any>();
  const now = Date.now();
  return json({
    ads: results.map((a) => { let meta = {}; try { meta = JSON.parse(a.meta || '{}'); } catch { /* none */ } const wd = workingDaysSince(a.updated_at, new Date(now)); return { ...a, meta, waiting_days: days(a.updated_at, now), working_days: wd, overdue: isOverdue(wd) }; }),
    settings: await getSettings(env),
  });
}
