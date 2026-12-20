// Email (Resend), the platform's standard for mail from overyondrdev.com (website repo docs/PLATFORM.md "Email").
//   From: MAIL_FROM ("ads@overyondrdev.com", a var), name MAIL_FROM_NAME. Key: the RESEND_API_KEY Worker secret
//   (a Resend key with sending access only, domain overyondrdev.com). Without the key nothing is sent and the bell
//   works as before; the admin setting `email_notifications` (src/settings.ts) turns email off without a deploy.
// Staging twin (STAGING = "1"): nothing is ever sent. Every email is kept in the staging Outbox (src/staging.ts).
// One message per person (nobody sees who else was told). Sending never fails the action that caused it.
//
// The platform's email rule (handbook 06 "Emails to people"; the kinds and limits are in ./email-rules.js):
//   - Never an email about your own action (`actor` is left out).
//   - At most one email per item per person per hour (`item`, checked against email_log) for mentions and other
//     optional mail: later ones stay in the bell. Asks (src/email-rules.js ASKS) always go right away.
//   - Every email: a subject naming the item and what is needed, one button, a plain-text part, a "You're getting
//     this because …" line, a footer link to Email settings, List-Unsubscribe (asks: the settings page; optional kinds:
//     a signed one-click link, plus List-Unsubscribe-Post), From ads@, Reply-To the person who acted.

import { captureMessage, isStaging, type StagingEnv } from './staging';
import { getSettings, type SettingsEnv } from './settings';
import { ASKS, ITEM_GAP_MS, OPTIONAL, nextAskSlot } from './email-rules.js';

export interface EmailEnv extends SettingsEnv {
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  MAIL_FROM_NAME?: string;
  APP_URL?: string;
  ALLOWED_EMAIL_DOMAINS?: string;
  STAGING_TEST_PRIVATE_JWK?: string;
}
export interface Mail {
  kind: string;                       // review_needed, changes_requested, review_reminder (asks); mention, summary (optional)
  subject: string;
  lead: string;                       // one or two sentences
  items?: { text: string; sub?: string }[];   // a short list (ads, campaigns)
  cta: string;                        // button label
  link: string;                       // where the button goes
  why: string;                        // "You're getting this because …"
  actionNeeded?: boolean;
  replyTo?: string | null;            // the person who acted, so replies reach them
  actor?: string | null;              // the person who acted: never emailed about it
  item?: string | null;               // what it is about (set:<id>, ad:<id>): one email per item per person per hour
}

export const RESEND_API = 'https://api.resend.com/emails/batch';
export const PORTAL = 'https://ads.overyondrdev.com';
export function appUrl(env: { APP_URL?: string }) {
  let u = env.APP_URL || PORTAL;
  while (u.endsWith('/')) u = u.slice(0, -1);   // no trailing slash (a loop, not a regex: CodeQL)
  return u;
}
/** Your profile page with Email settings (/me; older links to /?settings=email open it too). */
export const settingsUrl = (env: { APP_URL?: string }) => `${appUrl(env)}/me`;
export const UNSUBSCRIBE_PATH = '/email/unsubscribe';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const name = (email: string) => { const n = email.split('@')[0].split(/[._-]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1); };

/** May email go out at all? Staging: always (to the Outbox). Production: the key is set and the admin setting is on. */
export async function emailOn(env: EmailEnv): Promise<boolean> {
  if (!isStaging(env) && !env.RESEND_API_KEY) return false;
  return (await getSettings(env)).email_notifications;
}

// ------------------------------------------------------------------ one-click unsubscribe (signed links)
// The link turns ONE optional kind (mention or summary) off for ONE person. It is signed with HMAC-SHA256; the key is
// derived from the Resend key (production) or the staging test key (staging), so no extra secret is needed. Rotating
// the Resend key makes old links stop working: they then just open Email settings.
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
function linkSecret(env: EmailEnv): string | null {
  if (env.RESEND_API_KEY) return 'ads-unsubscribe:' + env.RESEND_API_KEY;
  if (isStaging(env) && env.STAGING_TEST_PRIVATE_JWK) return 'ads-unsubscribe-staging:' + env.STAGING_TEST_PRIVATE_JWK;
  return null;
}
async function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
/** A one-click token for (person, optional kind), or null when there is no key to sign with. */
export async function unsubscribeToken(env: EmailEnv, email: string, kind: string): Promise<string | null> {
  const secret = linkSecret(env);
  if (!secret || !OPTIONAL.includes(kind)) return null;
  const payload = `${email.toLowerCase()}|${kind}`;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(payload));
  return `${b64u(new TextEncoder().encode(payload))}.${b64u(sig)}`;
}
/** The person and kind a token turns off, or null (bad signature, unknown kind, no key). Constant-time check. */
export async function readUnsubscribeToken(env: EmailEnv, token: string): Promise<{ email: string; kind: string } | null> {
  const secret = linkSecret(env);
  const [p, s] = String(token || '').split('.');
  if (!secret || !p || !s || p.length > 400 || s.length > 100) return null;
  try {
    const payload = new TextDecoder().decode(unb64u(p));
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64u(s), new TextEncoder().encode(payload));
    if (!ok) return null;
    const [email, kind] = payload.split('|');
    return email && email.includes('@') && OPTIONAL.includes(kind) ? { email, kind } : null;
  } catch { return null; }
}
/** List-Unsubscribe headers for one person: asks open the settings; optional kinds get the one-click link. */
export async function listHeaders(env: EmailEnv, email: string, kind: string): Promise<Record<string, string>> {
  const token = await unsubscribeToken(env, email, kind);
  if (!token) return { 'List-Unsubscribe': `<${settingsUrl(env)}>` };
  return {
    'List-Unsubscribe': `<${appUrl(env)}${UNSUBSCRIBE_PATH}?t=${token}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

// ------------------------------------------------------------------ the message

export function renderEmail(m: Mail, settings = `${PORTAL}/me`): { html: string; text: string } {
  const items = (m.items || []).slice(0, 25);
  const more = (m.items || []).length - items.length;
  const optional = OPTIONAL.includes(m.kind);
  const foot = optional
    ? 'You can turn these emails off in Email settings, or with your mail app’s Unsubscribe.'
    : 'Emails that ask you to act can’t be switched off: work would wait without them. Everything else stays in the bell.';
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
<tr><td style="padding:16px 28px;border-top:1px solid #E7ECDF;font-size:12px;line-height:1.5;color:#4F6B35">${esc(m.why)}<br>${esc(foot)} <a href="${esc(settings)}" style="color:#1C300B">Email settings</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = [m.subject, '', m.lead, ...(items.length ? ['', ...items.map((i) => '- ' + i.text + (i.sub ? ' · ' + i.sub : '')), ...(more > 0 ? [`- and ${more} more`] : [])] : []),
    '', `${m.cta}: ${m.link}`, '', '--', m.why, foot, `Email settings: ${settings}`].join('\n');
  return { html, text };
}

/** People (lower case, allowed domains, not the actor) who haven't had an email about this item in the last hour. */
async function recipients(env: EmailEnv & StagingEnv, to: (string | null | undefined)[], m: Mail, now: number): Promise<string[]> {
  const domains = (env.ALLOWED_EMAIL_DOMAINS || 'overyondr.com').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  const actor = (m.actor || '').toLowerCase();
  let people = [...new Set(to.filter((e): e is string => !!e).map((e) => e.toLowerCase()))]
    .filter((e) => e !== actor && domains.some((d) => e.endsWith('@' + d)));
  // Asks are never held back (handbook PR #148): only optional kinds (mentions, summaries) wait for the next email.
  if (m.item && people.length && !ASKS.includes(m.kind)) {
    const since = new Date(now - ITEM_GAP_MS).toISOString();
    const { results } = await env.DB.prepare(`SELECT DISTINCT to_email FROM email_log WHERE item = ? AND created_at > ? AND status IN ('sent', 'outbox')
      AND to_email IN (${people.map(() => '?').join(',')})`).bind(m.item, since, ...people).all<{ to_email: string }>();
    const recent = new Set(results.map((r) => r.to_email));
    people = people.filter((p) => !recent.has(p));
  }
  return people;
}

/**
 * Email each person (one message each). Returns the people it went to (or who got it in the staging Outbox).
 * Left out: the actor, people outside the allowed domains, and (optional kinds only) anyone emailed about the same
 * item in the last hour. Asks are never held back.
 */
export async function sendEmail(env: EmailEnv & StagingEnv, to: (string | null | undefined)[], m: Mail, nowMs = Date.now()): Promise<string[]> {
  if (!(await emailOn(env))) return [];
  let people = await recipients(env, to, m, nowMs);
  if (!people.length) return [];
  // "Email twice a day" for asks: held for the next 9:00 / 14:00 Eastern working-day slot, then sent together.
  if (ASKS.includes(m.kind) && m.kind !== 'asks_digest') {
    const { results } = await env.DB.prepare(`SELECT email FROM email_prefs WHERE asks_mode = 'twice' AND email IN (${people.map(() => '?').join(',')})`)
      .bind(...people).all<{ email: string }>();
    const twice = new Set(results.map((r) => r.email));
    if (twice.size) {
      const ts = new Date(nowMs).toISOString(), due = nextAskSlot(new Date(nowMs));
      await env.DB.batch([...twice].map((p) => env.DB.prepare('INSERT INTO email_queue (to_email, kind, actor, text, link, created_at, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(p, 'ask', m.actor ?? null, m.subject.slice(0, 300), m.link.slice(0, 500), ts, due)));
      people = people.filter((p) => !twice.has(p));
      if (!people.length) return [];
    }
  }
  const { html, text } = renderEmail(m, settingsUrl(env));
  const ts = new Date(nowMs).toISOString();
  const fromAddr = env.MAIL_FROM || 'ads@overyondrdev.com';
  const replyTo = m.replyTo && m.replyTo.includes('@') ? m.replyTo : null;
  const logRows = (batch: string[], status: string, detail: string | null) => env.DB.batch(batch.map((p) =>
    env.DB.prepare('INSERT INTO email_log (created_at, kind, to_email, subject, status, detail, item) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(ts, m.kind, p, m.subject.slice(0, 200), status, detail, m.item ?? null))).catch((e) => console.error('email_log', e));
  if (isStaging(env)) {
    for (const p of people) {
      const h = await listHeaders(env, p, m.kind);
      const headers = Object.entries(h).map(([k, v]) => `\n${k}: ${v}`).join('');
      await captureMessage(env, m.kind, `To: ${p}\nFrom: ${env.MAIL_FROM_NAME || 'Yondr Ad Library'} <${fromAddr}>${replyTo ? `\nReply-To: ${replyTo}` : ''}${headers}\nSubject: ${m.subject}\n\n${text}`, m.link, 'email');
    }
    await logRows(people, 'outbox', null);
    return people;
  }
  const from = `${(env.MAIL_FROM_NAME || 'Yondr Ad Library').replace(/["<>]/g, '')} <${fromAddr}>`;
  const sent: string[] = [];
  for (let i = 0; i < people.length; i += 100) {
    const batch = people.slice(i, i + 100);
    let status = 'sent', detail: string | null = null;
    try {
      const messages = await Promise.all(batch.map(async (p) => ({
        from, to: [`${name(p)} <${p}>`], subject: m.subject, html, text,
        headers: await listHeaders(env, p, m.kind),
        ...(replyTo ? { reply_to: [replyTo] } : {}),
        tags: [{ name: 'kind', value: m.kind.replace(/[^\w-]/g, '_') }],
      })));
      const res = await fetch(RESEND_API, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json',
          // Resend drops a repeat with the same key (a retried Worker), so nobody gets the email twice.
          'idempotency-key': `ads-${m.kind}-${m.item || ''}-${ts}-${i}`.slice(0, 256),
        },
        body: JSON.stringify(messages),
      });
      if (!res.ok) { status = 'failed'; detail = `${res.status} ${(await res.text()).slice(0, 300)}`; console.error('resend', detail); }
    } catch (e) { status = 'failed'; detail = String((e as Error).message || e).slice(0, 300); console.error('resend', detail); }
    if (status === 'sent') sent.push(...batch);
    await logRows(batch, status, detail);
  }
  return sent;
}
