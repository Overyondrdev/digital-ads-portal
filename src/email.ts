// Email (Resend), the platform's standard for mail from overyondrdev.com (website repo docs/PLATFORM.md "Email").
//   From: MAIL_FROM ("ads@overyondrdev.com", a var), name MAIL_FROM_NAME. Key: the RESEND_API_KEY Worker secret
//   (a Resend key with sending access only, domain overyondrdev.com). Without the key nothing is sent and the bell
//   works as before; the admin setting `email_notifications` (src/settings.ts) turns email off without a deploy.
// Staging twin (STAGING = "1"): nothing is ever sent. Every email is kept in the staging Outbox (src/staging.ts).
// One message per person (nobody sees who else was told). Sending never fails the action that caused it.

import { captureMessage, isStaging, type StagingEnv } from './staging';
import { getSettings, type SettingsEnv } from './settings';

export interface EmailEnv extends SettingsEnv {
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  MAIL_FROM_NAME?: string;
  APP_URL?: string;
  ALLOWED_EMAIL_DOMAINS?: string;
}
export interface Mail {
  kind: string;                       // review_needed, changes_requested, approved, review_reminder
  subject: string;
  lead: string;                       // one or two sentences
  items?: { text: string; sub?: string }[];   // a short list (ads, campaigns)
  cta: string;                        // button label
  link: string;                       // where the button goes
  actionNeeded?: boolean;
  replyTo?: string | null;            // the person who acted, so replies reach them
}

export const RESEND_API = 'https://api.resend.com/emails/batch';
export const PORTAL = 'https://ads.overyondrdev.com';
export function appUrl(env: { APP_URL?: string }) {
  let u = env.APP_URL || PORTAL;
  while (u.endsWith('/')) u = u.slice(0, -1);   // no trailing slash (a loop, not a regex: CodeQL)
  return u;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const name = (email: string) => { const n = email.split('@')[0].split(/[._-]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1); };

/** May email go out at all? Staging: always (to the Outbox). Production: the key is set and the admin setting is on. */
export async function emailOn(env: EmailEnv): Promise<boolean> {
  if (!isStaging(env) && !env.RESEND_API_KEY) return false;
  return (await getSettings(env)).email_notifications;
}

export function renderEmail(m: Mail): { html: string; text: string } {
  const items = (m.items || []).slice(0, 25);
  const more = (m.items || []).length - items.length;
  const html = `<!doctype html><html><body style="margin:0;background:#FAFBF7;font-family:'Inter Tight',Arial,sans-serif;color:#1E1E1E">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FAFBF7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #E7ECDF;border-radius:16px;overflow:hidden">
<tr><td style="background:#1C300B;padding:18px 28px;color:#F4F9D1;font-size:12px;letter-spacing:.14em;text-transform:uppercase;font-weight:600">Yondr · Ad library</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-family:Fraunces,Georgia,serif;font-weight:500;font-size:22px;line-height:1.3;color:#1C300B">${esc(m.subject)}</h1>
<p style="margin:0 0 18px;font-size:16px;line-height:1.5">${esc(m.lead)}</p>
${items.length ? `<ul style="margin:0 0 22px;padding-left:20px;font-size:15px;line-height:1.5">${items.map((i) => `<li>${esc(i.text)}${i.sub ? ` <span style="color:#4F6B35">· ${esc(i.sub)}</span>` : ''}</li>`).join('')}${more > 0 ? `<li>and ${more} more</li>` : ''}</ul>` : ''}
<a href="${esc(m.link)}" style="display:inline-block;background:${m.actionNeeded ? '#DAFF6B' : '#1C300B'};color:${m.actionNeeded ? '#1C300B' : '#F4F9D1'};text-decoration:none;font-weight:700;font-size:15px;padding:13px 22px;border-radius:999px">${esc(m.cta)}</a>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #E7ECDF;font-size:12px;color:#4F6B35">You get this from the Yondr ad library because of your part in reviewing these ads. The same note is in the bell in the ad library. Admins can turn these emails off (People → How reviews work).</td></tr>
</table></td></tr></table></body></html>`;
  const text = [m.subject, '', m.lead, ...(items.length ? ['', ...items.map((i) => '- ' + i.text + (i.sub ? ' · ' + i.sub : '')), ...(more > 0 ? [`- and ${more} more`] : [])] : []), '', `${m.cta}: ${m.link}`].join('\n');
  return { html, text };
}

/** Email each person (one message each). Returns how many were sent (or kept in the staging Outbox). */
export async function sendEmail(env: EmailEnv & StagingEnv, to: (string | null | undefined)[], m: Mail): Promise<number> {
  const domains = (env.ALLOWED_EMAIL_DOMAINS || 'overyondr.com').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  const people = [...new Set(to.filter((e): e is string => !!e).map((e) => e.toLowerCase()))]
    .filter((e) => domains.some((d) => e.endsWith('@' + d)));
  if (!people.length || !(await emailOn(env))) return 0;
  const { html, text } = renderEmail(m);
  if (isStaging(env)) {
    for (const p of people)
      await captureMessage(env, m.kind, `To: ${p}\nFrom: ${env.MAIL_FROM_NAME || 'Yondr Ad Library'} <${env.MAIL_FROM || 'ads@overyondrdev.com'}>${m.replyTo ? `\nReply-To: ${m.replyTo}` : ''}\nSubject: ${m.subject}\n\n${text}`, m.link, 'email');
    return people.length;
  }
  const from = `${(env.MAIL_FROM_NAME || 'Yondr Ad Library').replace(/["<>]/g, '')} <${env.MAIL_FROM || 'ads@overyondrdev.com'}>`;
  const ts = new Date().toISOString();
  let sent = 0;
  for (let i = 0; i < people.length; i += 100) {
    const batch = people.slice(i, i + 100);
    let status = 'sent', detail: string | null = null;
    try {
      const res = await fetch(RESEND_API, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json',
          // Resend drops a repeat with the same key (a retried Worker), so nobody gets the email twice.
          'idempotency-key': `ads-${m.kind}-${ts}-${i}`.slice(0, 256),
        },
        body: JSON.stringify(batch.map((p) => ({
          from, to: [`${name(p)} <${p}>`], subject: m.subject, html, text,
          ...(m.replyTo && m.replyTo.includes('@') ? { reply_to: [m.replyTo] } : {}),
          tags: [{ name: 'kind', value: m.kind.replace(/[^\w-]/g, '_') }],
        }))),
      });
      if (!res.ok) { status = 'failed'; detail = `${res.status} ${(await res.text()).slice(0, 300)}`; console.error('resend', detail); }
    } catch (e) { status = 'failed'; detail = String((e as Error).message || e).slice(0, 300); console.error('resend', detail); }
    if (status === 'sent') sent += batch.length;
    await env.DB.batch(batch.map((p) => env.DB.prepare('INSERT INTO email_log (created_at, kind, to_email, subject, status, detail) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(ts, m.kind, p, m.subject.slice(0, 200), status, detail))).catch((e) => console.error('email_log', e));
  }
  return sent;
}
