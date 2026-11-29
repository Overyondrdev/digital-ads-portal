// DEV ONLY: adds fictional demo campaigns to your LOCAL library, so you can try the multi-campaign pages
// (Campaigns page, switcher, archive) with more than the Harvard campaign. It refuses to run against production.
//
//   npm run migrate:local && npm run seed:local -- --by you@overyondr.com   # the real Harvard ads first
//   node scripts/seed-demo.mjs --by you@overyondr.com                       # then these demo campaigns
//
// The demo campaigns reuse a few Harvard ad files (copied under their own keys) and are clearly named "(demo)".
// Fictional people only. Safe to re-run.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.includes('--remote')) { console.error('seed-demo is for local development only.'); process.exit(1); }
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--by');
const by = i > 0 ? process.argv[i + 1] : 'you@overyondr.com';
const wrangler = (args) => execFileSync('npx', ['wrangler', '-c', 'wrangler.toml', ...args], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
const q = (v) => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const ts = new Date().toISOString();

const CAMPAIGNS = [
  { id: 'demo-back-to-school-2027', name: 'Back to School 2027 (demo)', status: 'planned', start: '2027-07-15', end: '2027-09-30', owner: 'sam@overyondr.com',
    summary: 'Fictional demo campaign for local testing: phone-free classrooms for the new school year.',
    ads: [['h1-pouch-300x250', 'approved'], ['h1-pouch-728x90', 'approved'], ['h2-in-use-300x600', 'approved'], ['h2-in-use-300x250', 'in_review'],
      ['h3-pouch-320x50', 'in_review'], ['h3-in-use-336x280', 'needs_changes'], ['h1-motion-300x250', 'approved']],
    placements: [{ name: 'Google Display, school leaders (demo)', channel: 'google-display', status: 'planned', ads: 3 }],
    files: [['source/yondr-pouch.png', 'Pouch cut-out', 'image/png']] },
  { id: 'demo-spring-events-2026', name: 'Spring Events 2026 (demo)', status: 'archived', start: '2026-03-01', end: '2026-05-31', owner: 'alex@overyondr.com',
    summary: 'Fictional demo campaign, archived: shows how finished campaigns look.',
    ads: [['h4-pouch-300x250', 'approved'], ['h4-in-use-160x600', 'approved']], placements: [], files: [] },
];

const sql = [];
for (const c of CAMPAIGNS) {
  sql.push(`INSERT INTO ad_sets (id, name, summary, copy, created_by, created_at, updated_at, status, start_date, end_date, owner_email, archived_at)
    VALUES (${[c.id, c.name, c.summary, '{}', by, ts, ts, c.status, c.start, c.end, c.owner, c.status === 'archived' ? ts : null].map(q).join(', ')})
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, summary = excluded.summary, status = excluded.status, start_date = excluded.start_date, end_date = excluded.end_date, owner_email = excluded.owner_email;`);
  for (const [part, status] of c.ads) {
    const motion = part.includes('motion');
    const src = `${motion ? 'motion' : 'still'}/harvard-study-2026-${part}.${motion ? 'gif' : 'jpg'}`;
    const key = `sets/${c.id}/${src.replace('harvard-study-2026', c.id)}`;
    const [w, h] = part.split('-').pop().split('x').map(Number);
    wrangler(['r2', 'object', 'put', `yondr-ad-portal-assets/${key}`, '--file', join(root, 'seed', src), '--content-type', motion ? 'image/gif' : 'image/jpeg', '--local']);
    if (motion) wrangler(['r2', 'object', 'put', `yondr-ad-portal-assets/${key}.poster.jpg`, '--file', join(root, 'seed', src + '.poster.jpg'), '--content-type', 'image/jpeg', '--local']);
    const id = `${c.id}-${part}`;
    sql.push(`INSERT INTO ads (id, set_id, title, headline, variant, kind, format, width, height, bytes, r2_key, content_type, status, meta, uploaded_by, created_at, updated_at, poster_key)
      VALUES (${[id, c.id, `Demo ${part}`, 'Demo headline (' + part.split('-')[0] + ')', motion ? 'motion' : part.includes('in-use') ? 'in-use' : 'pouch', motion ? 'motion' : 'still',
        motion ? 'GIF' : 'JPEG', w, h, 40000, key, motion ? 'image/gif' : 'image/jpeg', status, '{}', by, ts, ts, motion ? key + '.poster.jpg' : null].map(q).join(', ')})
      ON CONFLICT(id) DO UPDATE SET status = excluded.status;`);
  }
  for (const p of c.placements) {
    sql.push(`INSERT INTO campaigns (set_id, name, channel, status, owner_email, created_by, created_at, updated_at)
      SELECT ${[c.id, p.name, p.channel, p.status, c.owner, by, ts, ts].map(q).join(', ')} WHERE NOT EXISTS (SELECT 1 FROM campaigns WHERE set_id = ${q(c.id)} AND name = ${q(p.name)});`);
    sql.push(`INSERT OR IGNORE INTO campaign_ads (campaign_id, ad_id, added_by, added_at)
      SELECT (SELECT id FROM campaigns WHERE set_id = ${q(c.id)} AND name = ${q(p.name)}), a.id, ${q(by)}, ${q(ts)} FROM ads a WHERE a.set_id = ${q(c.id)} AND a.status = 'approved' LIMIT ${p.ads};`);
  }
  for (const [src, name, type] of c.files) {
    const key = `sets/${c.id}/files/${src.split('/').pop()}`;
    wrangler(['r2', 'object', 'put', `yondr-ad-portal-assets/${key}`, '--file', join(root, 'seed', src), '--content-type', type, '--local']);
    sql.push(`INSERT OR IGNORE INTO set_files (r2_key, set_id, name, content_type, bytes, uploaded_by, created_at) VALUES (${[key, c.id, name, type, 50000, by, ts].map(q).join(', ')});`);
  }
}
const file = join(root, '.wrangler', 'seed-demo.sql');
writeFileSync(file, sql.join('\n') + '\n');
wrangler(['d1', 'execute', 'yondr-ad-portal-db', '--file', file, '--local', '--yes']);
console.log(`Added ${CAMPAIGNS.length} demo campaigns to the local library.`);
