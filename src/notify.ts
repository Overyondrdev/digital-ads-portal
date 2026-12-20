// Notifications: an in-app inbox for everyone (the bell), email only when the platform's email rule allows it
// (src/email.ts + src/email-rules.js: asks right away, mentions after 10 minutes, everything else bell + the optional
// roundups each person chooses; Resend, once the RESEND_API_KEY secret is set) and optional Slack messages.
// Slack: set the secret SLACK_WEBHOOK_URL (an incoming-webhook URL for the channel) with
//   npx wrangler -c wrangler.toml secret put SLACK_WEBHOOK_URL
// Without it, notifications are in-app only.
// Staging twin (STAGING = "1"): nothing is posted. Each Slack message is kept in the staging Outbox instead (src/staging.ts).

import { captureMessage, isStaging, type StagingEnv } from './staging';
import { appUrl, sendEmail, type EmailEnv, type Mail } from './email';
import { quietly, retry } from './resilience.js';

export interface NotifyEnv extends EmailEnv { DB: D1Database; SLACK_WEBHOOK_URL?: string; OWNER_EMAILS?: string; STAGING?: string }
export interface Note { kind: string; actor: string; setId?: string | null; adId?: string | null; text: string; slack?: boolean }

const now = () => new Date().toISOString();
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

// Editors and admins (including owners) – the people who act on suggestions and reviews.
export async function editors(env: NotifyEnv): Promise<string[]> {
  const own = (env.OWNER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  // Used to address notifications after a change is saved: retried, and if D1 still fails, the owners alone are told
  // rather than failing the change.
  const results = await quietly('editors', () => retry(() => env.DB.prepare("SELECT email FROM users WHERE role IN ('editor', 'admin')").all<{ email: string }>(), { label: 'editors' })
    .then((r) => r.results), [] as { email: string }[]);
  return [...new Set([...own, ...results.map((r) => r.email)])];
}

/**
 * Bell (and Slack) for `to`; with `mail`, also an email to mail.to (minus the person who acted).
 * Never throws: notifications follow a change that is already saved, so a failure is logged and the change stands.
 */
export async function notify(env: NotifyEnv, to: string[], n: Note, ctx?: ExecutionContext, mail?: Mail & { to: (string | null | undefined)[] }) {
  await quietly(`notify ${n.kind}`, () => deliver(env, to, n, ctx, mail));
}
async function deliver(env: NotifyEnv, to: string[], n: Note, ctx?: ExecutionContext, mail?: Mail & { to: (string | null | undefined)[] }) {
  const people = [...new Set(to)].filter((e) => e && e !== n.actor);
  if (people.length) {
    const ts = now();
    await quietly('bell', () => env.DB.batch(people.slice(0, 200).map((email) =>
      env.DB.prepare('INSERT INTO notifications (email, kind, actor, set_id, ad_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(email, n.kind, n.actor, n.setId ?? null, n.adId ?? null, n.text.slice(0, 500), ts))));
  }
  const PORTAL = appUrl(env);
  const link = n.setId ? `${PORTAL}/c/${n.setId}/ads${n.adId ? '#ad=' + n.adId : ''}` : n.adId ? `${PORTAL}/#ad=${n.adId}` : PORTAL;
  if (mail) {
    const send = sendEmail(env as NotifyEnv & StagingEnv, mail.to, { ...mail, actor: mail.actor ?? n.actor }).catch((e) => { console.error('email', e); return [] as string[]; });
    if (ctx) ctx.waitUntil(send); else await send;
  }
  if (n.slack === false) return;
  if (isStaging(env)) {
    await captureMessage(env as unknown as StagingEnv, n.kind, n.text, link);
  } else if (env.SLACK_WEBHOOK_URL) {
    const post = fetch(env.SLACK_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: `${n.text} <${link}|Open in the ad library>` }) }).catch((e) => { console.error('slack', String(e?.message || e)); });
    if (ctx) ctx.waitUntil(post); else await post;
  }
}

export async function inbox(request: Request, env: NotifyEnv, email: string, sub?: string) {
  if (request.method === 'POST' && sub === 'read') {
    const b: any = await request.json().catch(() => ({}));
    const ts = now();
    if (b.all) await env.DB.prepare('UPDATE notifications SET read_at = ? WHERE email = ? AND read_at IS NULL').bind(ts, email).run();
    else if (Number.isInteger(b.id)) await env.DB.prepare('UPDATE notifications SET read_at = ? WHERE email = ? AND id = ?').bind(ts, email, b.id).run();
    return json({ ok: true });
  }
  const [items, unread] = await env.DB.batch([
    // With the campaign's name, so the bell shows which campaign each item is about.
    env.DB.prepare('SELECT n.*, s.name AS set_name FROM notifications n LEFT JOIN ad_sets s ON s.id = n.set_id WHERE n.email = ? ORDER BY n.id DESC LIMIT 40').bind(email),
    env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE email = ? AND read_at IS NULL').bind(email),
  ]);
  return json({ items: items.results, unread: (unread.results[0] as any).n || 0 });
}
