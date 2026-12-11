// What CI checks (npm run check): strict TypeScript, syntax of every browser and Node script, no secrets in tracked
// files (scripts/secret-scan.mjs), the staging guard rails (scripts/check-staging.mjs), and that every ad in
// seed/ is under the 150 KB limit ad networks set, and no licensed 205TF font file is in the repository. Fast and needs no Cloudflare account.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
run('npx', ['tsc', '-p', 'tsconfig.json']);
for (const dir of ['public', 'generator', 'scripts', 'e2e', 'test']) {
  for (const f of readdirSync(dir)) if (/\.(m?js)$/.test(f)) run(process.execPath, ['--check', join(dir, f)]);
}
run(process.execPath, ['scripts/secret-scan.mjs']); // no API keys, tokens or private keys in tracked files
run(process.execPath, ['scripts/check-staging.mjs']); // production never gets the staging test sign-in
// The licensed brand fonts (Exposure, Milling; 205TF) are served from R2 by src/yondr-fonts.js, never kept here: no
// 205TF font file anywhere in the repository (it is public); the bucket is read only; both shared copies must be
// unchanged copies of overyondr-website-v1 scripts/shared (CI also compares them byte for byte).
const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const fontProblems = tracked.filter((f) => /(milling|205tf|exposure)[^/]*\.(otf|ttf|woff2?|eot)$/i.test(f))
  .map((f) => `${f}: licensed 205TF font files must never be in the repository (they are served from R2)`);
for (const [f, src] of [['src/yondr-fonts.js', 'fonts.js'], ['public/yondr-type.css', 'yondr-type.css']]) {
  if (!readFileSync(f, 'utf8').includes(`Source of truth: overyondr-website-v1/scripts/shared/${src}`)) fontProblems.push(`${f}: must be an unchanged copy of overyondr-website-v1/scripts/shared/${src}`);
}
for (const f of tracked.filter((f) => /^src\/.*\.(ts|js)$/.test(f))) {
  if (/YONDR_FONTS\s*\.\s*(put|delete|createMultipartUpload)\b/.test(readFileSync(f, 'utf8'))) fontProblems.push(`${f}: the YONDR_FONTS bucket is read only`);
}
if (fontProblems.length) {
  console.error(fontProblems.join('\n'));
  process.exit(1);
}
const LIMIT = 150_000;
const m = JSON.parse(readFileSync('seed/manifest.json', 'utf8'));
const over = m.creatives.filter((c) => statSync(join('seed', c.file)).size > LIMIT);
if (over.length) {
  console.error('Over 150 KB:\n' + over.map((c) => '  ' + c.file).join('\n'));
  process.exit(1);
}
console.log(`OK: types, scripts, and ${m.creatives.length} ads under 150 KB.`);
