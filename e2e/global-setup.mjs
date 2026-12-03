// Before every run: empty staging, recreate the test people and load the sample campaigns (scripts/seed-staging.mjs),
// so runs are repeatable.
import { loadFixture, resetStaging } from '../scripts/seed-staging.mjs';
import { KEY } from './helpers.mjs';

export default async function globalSetup() {
  console.log('staging reset:', JSON.stringify(await resetStaging(KEY)));
  console.log('sample data:', JSON.stringify(await loadFixture(KEY)));
}
