// Roles from Yondr Ops (src/ops-roles.ts) through the real Worker, as Ops sends them: X-Yondr-Ads: 1 and
// Origin https://ops.overyondrdev.com (locally X-Dev-Email stands in for the person's own session).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, EDITOR, OWNER, VIEWER, arrange, startPortal } from './helpers.mjs';

const OPS = { origin: 'https://ops.overyondrdev.com' };
let p;
before(async () => {
  p = await startPortal({ vars: { DEV_EMAIL: OWNER, OWNER_EMAILS: OWNER } });
  arrange(p.sql);
});
after(() => p?.close());
const put = (as, body, headers = OPS) => p.call(as, 'PUT', '/api/ops/roles', body, headers);
const NEW = 'nina.new@overyondr.com';

test('editors and viewers get 403 through the Ops path', async () => {
  for (const as of [EDITOR, VIEWER]) {
    assert.equal((await p.call(as, 'GET', '/api/ops/roles')).status, 403, as);
    assert.equal((await put(as, { email: NEW, role: 'editor' })).status, 403, as);
  }
});

test('GET: roles, hint, editors and admins; the secret owner is listed, locked', async () => {
  const r = await p.call(ADMIN, 'GET', '/api/ops/roles');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.roles.map((x) => x.id), ['editor', 'admin']);
  assert.match(r.body.hint, /Only admins give roles/);
  assert.deepEqual(r.body.people[0], { email: OWNER, name: null, role: 'admin', locked: 'secret', granted_by: null, granted_at: null });
  assert.ok(r.body.people.some((x) => x.email === EDITOR && x.role === 'editor'));
  assert.ok(!r.body.people.some((x) => x.email === VIEWER));
});

test('an admin grants and removes a role; each change is in the activity log "via ops"', async () => {
  let r = await put(ADMIN, { email: NEW, role: 'editor' });
  assert.equal(r.status, 200);
  assert.equal(p.sql.prepare('SELECT role, added_by FROM users WHERE email = ?').get(NEW).role, 'editor');
  r = await put(ADMIN, { email: NEW, role: null });
  assert.equal(r.status, 200);
  assert.equal(p.sql.prepare('SELECT role FROM users WHERE email = ?').get(NEW).role, 'viewer');
  const log = p.sql.prepare("SELECT actor, action, detail FROM activity WHERE target = ? ORDER BY id").all(NEW).map((a) => [a.actor, a.action, JSON.parse(a.detail).via]);
  assert.deepEqual(log, [[ADMIN, 'role_set', 'ops'], [ADMIN, 'role_removed', 'ops']]);
});

test('secret owners are immutable; no changing your own role; the last admin stays', async () => {
  let r = await put(ADMIN, { email: OWNER, role: 'editor' });
  assert.equal(r.status, 409);
  r = await put(ADMIN, { email: ADMIN, role: 'editor' });
  assert.equal(r.status, 403);
  r = await put(ADMIN, { email: NEW, role: 'boss' });
  assert.equal(r.status, 400);
  r = await put(ADMIN, { email: 'x@example.com', role: 'editor' });
  assert.equal(r.status, 400);
});

test('CSRF: the header is required and only Ops (or the library) may send the change; Ops only on this path', async () => {
  assert.equal((await put(ADMIN, { email: NEW, role: 'editor' }, { ...OPS, 'x-yondr-ads': null })).status, 403);
  assert.equal((await put(ADMIN, { email: NEW, role: 'editor' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await p.call(ADMIN, 'PUT', '/api/users/' + NEW, { role: 'editor' }, OPS)).status, 403);
});
