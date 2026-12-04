// Roles from Yondr Ops (owner's decision, 4 Dec 2026: "ops should have control over the entire site and all portals and
// profiles"). Ops → People & roles shows everyone's role in every portal and lets OWNERS change them there; the ad
// library changes its OWN roles with its OWN rules (src/roles.ts). Ops never writes this database.
//
//   GET /api/ops/roles   the library's roles and who holds them (editors and admins; owners from OWNER_EMAILS, locked)
//   PUT /api/ops/roles   { email, role }  role: 'editor' | 'admin' | null (= Viewer, the default role)
//
// Who: the signed-in person's own Yondr session (Ops forwards only the yondr_session cookie, over its service binding),
// and only an ADMIN here (owners from OWNER_EMAILS are always admins); editors and viewers get 403.
// CSRF: PUT needs X-Yondr-Ads: 1 and Origin https://ops.overyondrdev.com (src/index.ts accepts it on this path only).
// Never locks out: owners from OWNER_EMAILS can't be changed, nobody changes their own role, and the last admin stays.
// Every change is in the activity log with "via": "ops".
import { notify } from './notify';
import { can, log, owners, type RoleEnv, type Who } from './roles';

export const OPS_ROLES_PATH = '/api/ops/roles';
export const OPS_ORIGIN = 'https://ops.overyondrdev.com';
export const ROLES = [
  { id: 'editor', label: 'Editor', admin: false },
  { id: 'admin', label: 'Admin', admin: true },
];
const HINT = 'Everyone is a Viewer. Only admins give roles; owners set in the site’s settings are always admins and can’t be changed here.';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const err = (status: number, error: string) => json({ error }, status);

async function people(env: RoleEnv) {
  const own = owners(env);
  const { results } = await env.DB.prepare("SELECT email, role, added_by, updated_at FROM users WHERE role IN ('editor', 'admin') ORDER BY role, email")
    .all<{ email: string; role: string; added_by: string | null; updated_at: string | null }>();
  return [
    ...own.map((e) => ({ email: e, name: null, role: 'admin', locked: 'secret', granted_by: null, granted_at: null })),
    ...results.filter((u) => !own.includes(u.email))
      .map((u) => ({ email: u.email, name: null, role: u.role, locked: null, granted_by: u.added_by, granted_at: u.updated_at })),
  ];
}

/** Why this change may not happen, as [status, message], or null. Pure (tests). */
export function opsRoleProblem(p: { actorEmail: string; targetEmail: string; secretOwner: boolean; current: string | null; next: string | null; admins: number }):
  [number, string] | null {
  if (p.secretOwner) return [409, 'This owner is set in the site’s settings (OWNER_EMAILS) and is always an admin.'];
  if (p.targetEmail === p.actorEmail) return [403, 'You can’t change your own role. Ask another admin.'];
  if (p.next !== null && !ROLES.some((r) => r.id === p.next)) return [400, 'Choose Editor, Admin or No role (Viewer).'];
  if (p.current === 'admin' && p.next !== 'admin' && p.admins <= 1) return [409, 'This is the last admin. Make someone else an admin first.'];
  return null;
}

export async function opsRoles(request: Request, env: RoleEnv, who: Who): Promise<Response> {
  if (!can(who, 'admin')) return err(403, 'Only admins of the ad library can manage its roles from Ops.');
  if (request.method === 'GET') return json({ portal: 'ads', roles: ROLES, none_label: 'Viewer (no role)', hint: HINT, people: await people(env) });
  if (request.method !== 'PUT') return err(405, 'Method not allowed');

  const b: any = await request.json().catch(() => ({}));
  const email = String(b?.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@overyondr\.com$/.test(email)) return err(400, 'Use an @overyondr.com email address.');
  const next: string | null = b?.role === null || b?.role === '' || b?.role === undefined || b?.role === 'viewer' ? null : String(b.role);
  const own = owners(env);
  const row = await env.DB.prepare('SELECT role FROM users WHERE email = ?').bind(email).first<{ role: string }>();
  const current = row && row.role !== 'viewer' ? row.role : null;
  const dbAdmins = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first<{ n: number }>())!.n;
  const problem = opsRoleProblem({ actorEmail: who.email, targetEmail: email, secretOwner: own.includes(email), current, next, admins: own.length + dbAdmins });
  if (problem) return err(problem[0], problem[1]);
  if (current === next) return json({ ok: true, changed: false, people: await people(env) });

  const ts = new Date().toISOString();
  const role = next || 'viewer';
  await env.DB.prepare(`INSERT INTO users (email, role, added_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET role = excluded.role, added_by = excluded.added_by, updated_at = excluded.updated_at`).bind(email, role, who.email, ts, ts).run();
  await log(env, who.email, next ? 'role_set' : 'role_removed', email, { role, from: current || 'viewer', via: 'ops' });
  if (next) await notify(env as any, [email], { kind: 'role', actor: who.email, text: `${who.email.split('@')[0]} made you ${next === 'admin' ? 'an admin' : 'an editor'} in the ad library. Take a look at what’s new.` } as any);
  return json({ ok: true, changed: true, people: await people(env) });
}
