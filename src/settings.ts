// Process settings: how the ad library's review process works, changeable by an admin without a deploy.
// Each setting has a default here (the configuration, optionally set per Worker with a var of the same name in
// upper case, e.g. SEPARATE_REVIEWER = "on"); an admin's choice on the People page is stored in D1
// `settings` (migration 0006) and wins. Every change is logged in `activity`.
//
//   separate_reviewer    A different person must approve. When on, nobody can approve an ad they uploaded or last
//                        re-rendered/replaced (single, bulk or review queue), and uploads can't start as Approved.
//                        Default OFF: any editor can approve any ad.
//   email_notifications  The ad library's master switch for email (review requests, changes requested, reminders,
//                        mentions, daily summaries). Default ON, but nothing is sent until the RESEND_API_KEY secret is
//                        set (src/email.ts); the bell works either way. What each person gets follows the platform's
//                        email rule (src/email-rules.js) and their own Email settings (src/mail-jobs.ts).
//
// Retired (20 Dec 2026): `reminder_days`. The platform's email rule fixes reminders at two per ask, after 2 and 5
// working days (src/email-rules.js), so a "remind after N days, every day" number could break the cap. A stored row is
// ignored (getSettings skips unknown keys); the REMINDER_DAYS var is no longer read.

import { can, log, type Who } from './roles';

export interface Settings { separate_reviewer: boolean; email_notifications: boolean }
export interface SettingsEnv { DB: D1Database; SEPARATE_REVIEWER?: string; EMAIL_NOTIFICATIONS?: string; RESEND_API_KEY?: string; STAGING?: string }

type Def = { label: string; help: string; type: 'boolean'; default: boolean } | { label: string; help: string; type: 'number'; default: number; min: number; max: number; unit: string };
export const SETTINGS: Record<keyof Settings, Def> = {
  separate_reviewer: {
    label: 'A different person must approve each ad', type: 'boolean', default: false,
    help: 'When on, nobody can approve an ad they uploaded or last edited (copy edits, re-renders and replaced files count), and new uploads can’t start as Approved. Off: any editor can approve any ad.',
  },
  email_notifications: {
    label: 'Send email from the ad library', type: 'boolean', default: true,
    help: 'Only what needs the person: review requests (to the campaign’s reviewer, or every editor if it has none), “changes requested” to whoever uploaded or last edited the ad, at most two reminders per ad (after 2 and 5 working days), and mentions and roundups as each person chooses in their own Email settings (their profile). Everything else, like “approved”, stays in the bell. Off: no email at all.',
  },
};

const on = (v: unknown) => v === true || v === 1 || v === '1' || v === 'on' || v === 'true';
const num = (v: unknown, d: Extract<Def, { type: 'number' }>) => {
  const n = typeof v === 'number' ? v : parseInt(String(v), 10);
  return Number.isInteger(n) && n >= d.min && n <= d.max ? n : null;
};
const ENV_KEY: Record<keyof Settings, keyof SettingsEnv> = { separate_reviewer: 'SEPARATE_REVIEWER', email_notifications: 'EMAIL_NOTIFICATIONS' };

/** The defaults from configuration (code, or a Worker var that overrides it). */
export function configDefaults(env: SettingsEnv): Settings {
  const out: Record<string, boolean | number> = {};
  for (const [k, d] of Object.entries(SETTINGS) as [keyof Settings, Def][]) {
    const raw = env[ENV_KEY[k]];
    out[k] = d.type === 'boolean' ? (raw ? on(raw) : d.default) : (raw !== undefined && num(raw, d) !== null ? num(raw, d)! : d.default);
  }
  return out as unknown as Settings;
}

/** The settings in force: an admin's choice in D1, else the configured default. */
export async function getSettings(env: SettingsEnv): Promise<Settings> {
  const out: Record<string, boolean | number> = { ...configDefaults(env) };
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  for (const r of results) {
    const d = SETTINGS[r.key as keyof Settings];
    if (!d) continue;
    if (d.type === 'boolean') out[r.key] = on(r.value);
    else { const n = num(r.value, d); if (n !== null) out[r.key] = n; }
  }
  return out as unknown as Settings;
}

/** Did this person upload the ad, or make its current file (re-render after a copy edit, or a replaced file)? */
export function isAuthor(ad: { uploaded_by?: string | null; meta?: string | Record<string, any> | null }, email: string): boolean {
  return authors(ad).includes(email);
}
/** Who made an ad: its uploader and whoever last re-rendered or replaced its file (they hear about its review). */
export function authors(ad: { uploaded_by?: string | null; meta?: string | Record<string, any> | null }): string[] {
  let meta: Record<string, any> = {};
  try { meta = typeof ad.meta === 'string' ? JSON.parse(ad.meta || '{}') : ad.meta || {}; } catch { /* none */ }
  return [...new Set([ad.uploaded_by, meta.rerenderedBy].filter((e): e is string => typeof e === 'string' && e.includes('@')))];
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/** GET /api/settings (anyone signed in: the app hides what the rules refuse), PUT /api/settings (admins). */
export async function settingsApi(request: Request, env: SettingsEnv, who: Who): Promise<Response> {
  const describe = async () => {
    const { results } = await env.DB.prepare('SELECT key, updated_by, updated_at FROM settings').all<any>();
    return json({
      settings: await getSettings(env),
      defaults: configDefaults(env),
      about: Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, { ...s, ...(results.find((r) => r.key === k) || {}) }])),
      // Is email set up? (The key itself is never shown.) Staging keeps every email in its Outbox instead.
      email: { configured: !!env.RESEND_API_KEY, staging: env.STAGING === '1' },
    });
  };
  if (request.method === 'GET') return describe();
  if (request.method !== 'PUT') return json({ error: 'Method not allowed' }, 405);
  if (!can(who, 'admin')) return json({ error: 'Only admins can change how the review process works.' }, 403);
  const b: any = await request.json().catch(() => ({}));
  const keys = Object.keys(SETTINGS).filter((k) => k in b) as (keyof Settings)[];
  if (!keys.length) return json({ error: 'Nothing to change.' }, 400);
  const values: Record<string, string> = {};
  for (const k of keys) {
    const d = SETTINGS[k];
    if (d.type === 'boolean') {
      if (typeof b[k] !== 'boolean') return json({ error: 'Settings like this are on (true) or off (false).' }, 400);
      values[k] = b[k] ? '1' : '0';
    } else {
      const n = num(b[k], d);
      if (n === null || typeof b[k] !== 'number') return json({ error: `${d.label}: a whole number from ${d.min} to ${d.max}.` }, 400);
      values[k] = String(n);
    }
  }
  const before = await getSettings(env);
  const ts = new Date().toISOString();
  await env.DB.batch(keys.map((k) => env.DB.prepare(`INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .bind(k, values[k], who.email, ts)));
  for (const k of keys) if ((before as any)[k] !== b[k]) await log(env, who.email, 'setting_changed', null, { setting: k, value: b[k] });
  return describe();
}
