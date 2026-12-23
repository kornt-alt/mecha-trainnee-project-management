// Applies the reviewed migration sequence only to the isolated migration-test target.
'use strict';

const { main } = require('./migrate');

const MIGRATIONS = Object.freeze([
  'schema.sql',
  'telegram_central_bot.sql',
  'telegram_central_routing.sql',
  'telegram_central_delivery_attempts.sql',
  'telegram_central_delivery_outcomes.sql',
  'telegram_central_reconciliation.sql',
]);

async function run(options = {}) {
  for (const fileName of MIGRATIONS) {
    const result = await main({ ...options, fileName, targetKind: 'migrationTest' });
    if (!result.ok) return result;
  }
  return { ok: true, state: 'applied' };
}

if (require.main === module) {
  run().then((result) => { if (!result.ok) process.exitCode = 1; }).catch((error) => {
    const message = error?.code === 'MIGRATION_CONFIG_INVALID' ? error.message : 'Migration test command failed before connecting';
    console.error(`[migrate-test] ${message}`);
    process.exitCode = 1;
  });
}

module.exports = { run, MIGRATIONS };
