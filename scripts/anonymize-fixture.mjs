// Usage: node scripts/anonymize-fixture.mjs accounts.json activities.json > fixture.json
// Same logic as the Diagnostics page "Download fixtures" step (Node 24 loads the .ts directly).
import { readFileSync } from 'node:fs';
import { createAnonymizer } from '../src/dev/anonymize.ts';

const [accountsFile, activitiesFile] = process.argv.slice(2);
if (!accountsFile || !activitiesFile) {
  console.error('usage: anonymize-fixture.mjs <accounts.json> <activities.json>');
  process.exit(1);
}
const anon = createAnonymizer();
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
// Accounts first so account ids get their `account-` kind before activities reference them.
const accounts = anon(read(accountsFile));
const activities = anon(read(activitiesFile));
console.log(JSON.stringify({ accounts, activities }, null, 2));
