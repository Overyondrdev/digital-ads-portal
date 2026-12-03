// The review flow: who is asked to review, who hears the outcome, the daily reminder and the cross-campaign review
// queue. Rules (README "Review flow"; process settings in src/settings.ts):
//   - Review requested (uploads, re-renders): the campaign's reviewer (ad_sets.reviewer_email, migration 0007), or
//     every editor and admin when it has none or the reviewer made the ads themselves. Bell + email.
//   - Needs changes / thumbs-down: the bell as before (editors and the ad's authors); email to the authors (whoever
//     uploaded the ad or last re-rendered/replaced it).
//   - Approved: the authors (bell + email). Never Slack.
//   - Daily reminder (cron, weekdays; staging: POST /__staging/reminders): each reviewer gets one message listing
//     the ads waiting longer than `reminder_days` (default 3; 0 = off), at most once a day.
//   - GET /api/review (editors): every ad in review in campaigns that aren't archived, oldest first.

import { editors, notify, type NotifyEnv } from './notify';
import { appUrl } from './email';
import { authors, getSettings } from './settings';
import { can, type Who } from './roles';

export interface ReviewEnv extends NotifyEnv { OWNER_EMAILS?: string; DEFAULT_ROLE?: string }

const first = (email: string) => { const n = email.split('@')[0].split(/[._-]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1); };
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const days = (iso: string, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));
const waited = (n: number) => (n === 0 ? 'today' : n === 1 ? '1 day' : n + ' days');

/** Who reviews this campaign: its reviewer, else every editor and admin (also when the reviewer is the one asking). */
export async function reviewersFor(env: ReviewEnv, setId: string, actor?: string): Promise<{ to: string[]; reviewer: string | null }> {
  const s = await env.DB.prepare('SELECT reviewer_email FROM ad_sets WHERE id = ?').bind(setId).first<{ reviewer_email: string | null }>();
  const r = s?.reviewer_email || null;
  if (r && r !== actor) return { to: [r], reviewer: r };
  return { to: await editors(env), reviewer: r };
}

/** After uploads or re-renders: ask for a review. */
export async function requestReview(env: ReviewEnv, setId: string, actor: string, count: number, uploaded: boolean, adId: string | null, ctx?: ExecutionContext) {
  const { to } = await reviewersFor(env, setId, actor);
  const set = await env.DB.prepare('SELECT name FROM ad_sets WHERE id = ?').bind(setId).first<{ name: string }>();
  const what = count === 1 ? 'an ad' : count + ' ads';
  const text = `${first(actor)} ${uploaded ? 'uploaded' : 'updated'} ${what}; ${count === 1 ? 'it needs' : 'they need'} review.`;
  await notify(env, to, { kind: 'review_needed', actor, setId, adId, text }, ctx, {
    to, kind: 'review_needed', actionNeeded: true, replyTo: actor,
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
    await notify(env, [person], { kind, actor: who.email, setId: sameSet ? setId : null, adId: one ? one.id : null, text, slack: approved ? false : undefined }, ctx, {
      to: [person], kind, actionNeeded: !approved, replyTo: who.email,
      subject: approved ? `Approved: ${one ? one.title : ads.length + ' ads'}` : `Changes requested: ${one ? one.title : ads.length + ' ads'}`,
      lead: approved
        ? `${first(who.email)} approved ${one ? 'your ad' : ads.length + ' of your ads'}. Viewers can now see and download ${one ? 'it' : 'them'}.`
        : `${first(who.email)} asked for changes on ${one ? 'your ad' : ads.length + ' of your ads'}. Their note, if they left one, is in the ad’s comments.`,
      items: ads.map((a) => ({ text: a.title, sub: `${a.width}×${a.height} · ${a.set_name || a.set_id}` })),
      cta: approved ? 'See the ads' : 'Open the ads', link,
    });
  }
}

/** The daily reminder. `olderThan` overrides the setting (staging tests). Returns what was sent. */
export async function sendReminders(env: ReviewEnv, olderThan?: number, now = Date.now()) {
  const s = await getSettings(env);
  const n = olderThan ?? s.reminder_days;
  if (olderThan === undefined && !n) return { reminded: 0, waiting: 0, off: true };
  const cutoff = new Date(now - n * 86_400_000).toISOString();
  const { results } = await env.DB.prepare(`SELECT a.id, a.set_id, a.updated_at, s.name AS set_name, s.reviewer_email FROM ads a JOIN ad_sets s ON s.id = a.set_id
    WHERE a.status = 'in_review' AND a.removed_at IS NULL AND COALESCE(s.status, 'active') != 'archived' AND a.updated_at <= ? ORDER BY a.updated_at`).bind(cutoff).all<any>();
  if (!results.length) return { reminded: 0, waiting: 0 };
  // Per campaign: how many, and since when. Then per person: the campaigns they review.
  const camps = new Map<string, { id: string; name: string; reviewer: string | null; count: number; oldest: string }>();
  for (const a of results) {
    const c = camps.get(a.set_id) || { id: a.set_id, name: a.set_name, reviewer: a.reviewer_email, count: 0, oldest: a.updated_at };
    c.count++;
    camps.set(a.set_id, c);
  }
  const everyone = await editors(env);
  const per = new Map<string, typeof camps extends Map<any, infer V> ? V[] : never>();
  for (const c of camps.values()) for (const p of c.reviewer ? [c.reviewer] : everyone) per.set(p, [...(per.get(p) || []), c]);
  const today = new Date(now).toISOString().slice(0, 10);
  let reminded = 0;
  for (const [person, list] of per) {
    // At most once a day per person (a re-fired cron or a second staging run doesn't repeat it).
    if (await env.DB.prepare("SELECT 1 FROM notifications WHERE email = ? AND kind = 'review_reminder' AND created_at >= ?").bind(person, today).first()) continue;
    const total = list.reduce((t, c) => t + c.count, 0);
    const oldest = days(list.reduce((o, c) => (c.oldest < o ? c.oldest : o), list[0].oldest), now);
    const since = n ? ` more than ${waited(n)}` : '';
    const text = `${total === 1 ? '1 ad has' : total + ' ads have'} waited${since} for your review (oldest: ${waited(oldest)}): ${list.map((c) => `${c.name} (${c.count})`).join(', ')}.`;
    await notify(env, [person], { kind: 'review_reminder', actor: 'ad-library', text, slack: false }, undefined, {
      to: [person], kind: 'review_reminder', actionNeeded: true,
      subject: `${total === 1 ? '1 ad is' : total + ' ads are'} waiting for your review`,
      lead: `${total === 1 ? 'This ad has' : 'These ads have'} been waiting${since} (the oldest ${waited(oldest)}). Viewers only see approved ads, so they can’t use ${total === 1 ? 'it' : 'them'} yet.`,
      items: list.map((c) => ({ text: c.name, sub: `${c.count} waiting, oldest ${waited(days(c.oldest, now))}` })),
      cta: 'Open the review queue', link: `${appUrl(env)}/review`,
    });
    reminded++;
  }
  return { reminded, waiting: results.length };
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
    ads: results.map((a) => { let meta = {}; try { meta = JSON.parse(a.meta || '{}'); } catch { /* none */ } return { ...a, meta, waiting_days: days(a.updated_at, now) }; }),
    settings: await getSettings(env),
  });
}
