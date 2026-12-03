// Process settings: how the ad library's review process works, changeable by an admin without a deploy.
// Each setting has a default here (the configuration, optionally set per Worker with a var of the same name in
// upper case, e.g. SEPARATE_REVIEWER = "on"); an admin's choice on the People page is stored in D1 `settings`
// (migration 0006) and wins. Every change is logged in `activity`.
//
//   separate_reviewer  A different person must approve. When on, nobody can approve an ad they uploaded or last
//                      re-rendered/replaced (single, bulk or review queue), and uploads can't start as Approved.
//                      Default OFF: today's behaviour (any editor can approve any ad).

import { can, log, type Who } from './roles';

export interface Settings { separate_reviewer: boolean }
export interface SettingsEnv { DB: D1Database; SEPARATE_REVIEWER?: string }

export const SETTINGS: Record<keyof Settings, { label: string; help: string; default: boolean }> = {
  separate_reviewer: {
    label: 'A different person must approve each ad',
    help: 'When on, nobody can approve an ad they uploaded or last edited (copy edits, re-renders and replaced files count), and new uploads can’t start as Approved. Off: any editor can approve any ad.',
    default: false,
  },
};

const on = (v: unknown) => v === true || v === 1 || v === '1' || v === 'on' || v === 'true';

/** The defaults from configuration (code, or a Worker var that overrides it). */
export function configDefaults(env: SettingsEnv): Settings {
  return { separate_reviewer: env.SEPARATE_REVIEWER ? on(env.SEPARATE_REVIEWER) : SETTINGS.separate_reviewer.default };
}

/** The settings in force: an admin's choice in D1, else the configured default. */
export async function getSettings(env: SettingsEnv): Promise<Settings> {
  const out = configDefaults(env);
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  for (const r of results) if (r.key in out) (out as any)[r.key] = on(r.value);
  return out;
}

/** Did this person upload the ad, or make its current file (re-render after a copy edit, or a replaced file)? */
export function isAuthor(ad: { uploaded_by?: string | null; meta?: string | Record<string, any> | null }, email: string): boolean {
  let meta: Record<string, any> = {};
  try { meta = typeof ad.meta === 'string' ? JSON.parse(ad.meta || '{}') : ad.meta || {}; } catch { /* none */ }
  return ad.uploaded_by === email || meta.rerenderedBy === email;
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
      about: Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, { label: s.label, help: s.help, ...(results.find((r) => r.key === k) || {}) }])),
    });
  };
  if (request.method === 'GET') return describe();
  if (request.method !== 'PUT') return json({ error: 'Method not allowed' }, 405);
  if (!can(who, 'admin')) return json({ error: 'Only admins can change how the review process works.' }, 403);
  const b: any = await request.json().catch(() => ({}));
  const keys = Object.keys(SETTINGS).filter((k) => k in b);
  if (!keys.length) return json({ error: 'Nothing to change.' }, 400);
  if (keys.some((k) => typeof b[k] !== 'boolean')) return json({ error: 'Settings are on (true) or off (false).' }, 400);
  const before = await getSettings(env);
  const ts = new Date().toISOString();
  await env.DB.batch(keys.map((k) => env.DB.prepare(`INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .bind(k, b[k] ? '1' : '0', who.email, ts)));
  for (const k of keys) if ((before as any)[k] !== b[k]) await log(env, who.email, 'setting_changed', null, { setting: k, value: b[k] });
  return describe();
}
