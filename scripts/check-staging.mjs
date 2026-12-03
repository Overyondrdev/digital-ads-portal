#!/usr/bin/env node
// Guard rails for the staging twin (run by `npm run check` and CI). Fails if:
//   - the PRODUCTION config (top level of wrangler.toml) has STAGING, STAGING_TEST_JWK or STAGING_TEST_PRIVATE_JWK
//     (they turn on the test sign-in, so production must never have them), or
//   - the staging environment could touch production: same Worker name, host, database or bucket, Slack configured,
//     or workers_dev / preview_urls not false.
import { experimental_readRawConfig } from 'wrangler';
import { stagingProblems } from './staging-rules.mjs';

const { rawConfig } = experimental_readRawConfig({ config: process.argv[2] || 'wrangler.toml' });
const problems = stagingProblems(rawConfig);
if (problems.length) {
  console.error(problems.map((x) => '✗ ' + x).join('\n'));
  process.exit(1);
}
console.log('check-staging: production has no staging settings; staging is separate from production');
