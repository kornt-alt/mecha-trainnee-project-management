// Preflights and, only with explicit acknowledgements, applies Central Telegram migrations.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { parseProductionMigrationConfig } = require('../config/productionMigration');
const { inspectMigration, splitSqlStatements, CENTRAL_MIGRATIONS, migrationChecksum } = require('./migrate');

const MIGRATIONS = Object.freeze([
  'telegram_central_bot.sql', 'telegram_central_routing.sql', 'telegram_central_delivery_attempts.sql',
  'telegram_central_delivery_outcomes.sql', 'telegram_central_reconciliation.sql',
]);

async function runProductionMigration(options = {}) {
  const config = options.config || parseProductionMigrationConfig(options.env || process.env, options.configDependencies);
  if (!config.ssl || config.ssl.rejectUnauthorized !== true || config.ssl.verifyIdentity !== true || config.ssl.servername !== config.host || !config.ssl.ca) {
    return { ok: false, state: 'tls_configuration_invalid' };
  }
  const logger = options.logger || console;
  let connection;
  try {
    connection = await (options.createConnection || mysql.createConnection)({
      host: config.host, port: config.port, user: config.user, password: config.password, database: config.database,
      ssl: config.ssl, multipleStatements: false, enableKeepAlive: true,
    });
    const [rows] = await connection.query('SELECT CURRENT_USER() AS authenticated_account, DATABASE() AS selected_database');
    if (!rows?.[0] || rows[0].authenticated_account !== config.expectedAccount || rows[0].selected_database !== config.database) {
      return { ok: false, state: 'identity_mismatch' };
    }

    const files = options.migrationFiles || MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, name), 'utf8') }));
    if (files.length !== MIGRATIONS.length || files.some((file, index) => file.name !== MIGRATIONS[index])) return { ok: false, state: 'migration_plan_invalid' };
    const statuses = [];
    for (const file of files) {
      const spec = CENTRAL_MIGRATIONS[file.name];
      if (!spec || migrationChecksum(file.sql) !== spec.checksum) return { ok: false, state: 'checksum_drift' };
      let state;
      try { state = await (options.inspectMigration || inspectMigration)(connection, file.name, CENTRAL_MIGRATIONS); }
      catch { return { ok: false, state: 'schema_inspection_failed' }; }
      statuses.push(state);
    }
    if (statuses.some((state) => !['applied', 'unapplied'].includes(state))) return { ok: false, state: 'schema_state_invalid', statuses };
    let unappliedSeen = false;
    for (const state of statuses) {
      if (state === 'unapplied') unappliedSeen = true;
      else if (unappliedSeen) return { ok: false, state: 'dependency_state_invalid', statuses };
    }
    const validAttestation = typeof options.backupReference === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(options.backupReference)
      && typeof options.operatorId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(options.operatorId);
    const authorized = options.productionConfirmed === true && options.backupAcknowledged === true
      && options.accountDesignReviewed === true && options.migrationConfirmed === true && validAttestation;
    if (!authorized) return { ok: true, state: 'preflight_complete', statuses };

    for (let index = 0; index < files.length; index += 1) {
      if (statuses[index] === 'applied') continue;
      try {
        for (const statement of splitSqlStatements(files[index].sql)) await connection.query(statement);
      } catch (error) {
        logger.error(`[production-migrate] stopped (ddl_outcome_ambiguous; code=${/^[A-Z0-9_]+$/.test(error?.code || '') ? error.code : 'UNKNOWN'}); inspect schema before any retry`);
        return { ok: false, state: 'manual_inspection_required' };
      }
      let state;
      try { state = await (options.inspectMigration || inspectMigration)(connection, files[index].name, CENTRAL_MIGRATIONS); }
      catch { return { ok: false, state: 'post_apply_inspection_failed' }; }
      if (state !== 'applied') return { ok: false, state: 'post_apply_verification_failed', migration: files[index].name };
    }
    return { ok: true, state: 'applied' };
  } catch (error) {
    logger.error(`[production-migrate] stopped (${/PRODUCTION_MIGRATION_CONFIG_INVALID|DATABASE_TARGET_REJECTED/.test(error?.code || '') ? 'configuration_invalid' : 'migration_failed'}); inspect schema before any retry`);
    return { ok: false, state: 'migration_failed' };
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}

function parseCliArguments(argv) {
  if (!Array.isArray(argv) || argv.some((arg) => typeof arg !== 'string')) throw new Error('Invalid production migration arguments');
  const seen = new Set();
  const values = {};
  for (const argument of argv) {
    if (argument === '--production' || argument === '--backup-acknowledged' || argument === '--account-design-reviewed' || argument === '--confirm-migrate') {
      if (seen.has(argument)) throw new Error('Duplicate production migration option');
      seen.add(argument);
      continue;
    }
    const match = /^(--backup-reference|--operator)=([A-Za-z0-9][A-Za-z0-9._:-]{2,127})$/.exec(argument);
    if (!match || seen.has(match[1])) throw new Error('Invalid production migration option');
    seen.add(match[1]);
    values[match[1]] = match[2];
  }
  for (const required of ['--production', '--backup-acknowledged', '--account-design-reviewed', '--confirm-migrate', '--backup-reference', '--operator']) {
    if (!seen.has(required)) throw new Error('Required production migration confirmation is missing');
  }
  return { backupReference: values['--backup-reference'], operatorId: values['--operator'] };
}

async function main(argv = process.argv.slice(2), dependencies = {}) {
  const attestations = parseCliArguments(argv);
  const result = await runProductionMigration({
    ...dependencies,
    productionConfirmed: true,
    backupAcknowledged: true,
    accountDesignReviewed: true,
    migrationConfirmed: true,
    backupReference: attestations.backupReference,
    operatorId: attestations.operatorId,
  });
  if (!result.ok) process.exitCode = 1;
  return result;
}

if (require.main === module) main().catch(() => {
  console.error('[production-migrate] stopped (explicit_confirmation_required_or_configuration_invalid)');
  process.exitCode = 1;
});

module.exports = { main, runProductionMigration, parseCliArguments, MIGRATIONS };
