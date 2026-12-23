// Resolves only explicitly supplied production schema-migration settings.
'use strict';

const fs = require('node:fs');
const tls = require('node:tls');
const net = require('node:net');

const KEYS = Object.freeze([
  'DB_PRODUCTION_MIGRATION_HOST', 'DB_PRODUCTION_MIGRATION_PORT', 'DB_PRODUCTION_MIGRATION_NAME',
  'DB_PRODUCTION_MIGRATION_USER', 'DB_PRODUCTION_MIGRATION_PASSWORD',
  'DB_PRODUCTION_MIGRATION_EXPECTED_ACCOUNT', 'DB_PRODUCTION_MIGRATION_TLS_CA',
]);

function reject() {
  const error = new Error('Production migration configuration is invalid');
  error.code = 'PRODUCTION_MIGRATION_CONFIG_INVALID';
  return error;
}

function parseProductionMigrationConfig(env, dependencies = {}) {
  if (!env || typeof env !== 'object' || KEYS.some((key) => typeof env[key] !== 'string' || !env[key].trim())) throw reject();
  const host = env.DB_PRODUCTION_MIGRATION_HOST;
  const database = env.DB_PRODUCTION_MIGRATION_NAME;
  const user = env.DB_PRODUCTION_MIGRATION_USER;
  const expectedAccount = env.DB_PRODUCTION_MIGRATION_EXPECTED_ACCOUNT;
  const rawPort = env.DB_PRODUCTION_MIGRATION_PORT;
  const port = Number(rawPort);
  if (!/^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(host)
    || net.isIP(host) || host === 'localhost' || !/^\d+$/.test(rawPort) || !Number.isSafeInteger(port) || port < 1 || port > 65535
    || !/^[A-Za-z0-9_]{1,64}$/.test(database) || ['project_management_dev', 'project_management_migration_test'].includes(database)
    || user !== 'mecha_schema_migrator' || !new RegExp(`^${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}@${host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).test(expectedAccount)
    || (env.DB_PRODUCTION_MIGRATION_TLS_VERIFY !== undefined && env.DB_PRODUCTION_MIGRATION_TLS_VERIFY !== 'true')
    || !env.DB_PRODUCTION_MIGRATION_TLS_CA.startsWith('/')) throw reject();

  let ca;
  let fd;
  const openFile = dependencies.openFile || fs.openSync;
  const fstat = dependencies.fstat || fs.fstatSync;
  const readFile = dependencies.readFile || fs.readFileSync;
  const closeFile = dependencies.closeFile || fs.closeSync;
  try {
    if (dependencies.loadCa) ca = dependencies.loadCa(env.DB_PRODUCTION_MIGRATION_TLS_CA);
    else {
      fd = openFile(env.DB_PRODUCTION_MIGRATION_TLS_CA, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const metadata = fstat(fd);
      if (!metadata.isFile() || metadata.size < 1 || metadata.size > 1048576 || (metadata.mode & 0o022) !== 0
        || (metadata.uid !== 0 && metadata.uid !== process.geteuid?.())) throw reject();
      ca = readFile(fd, 'utf8');
    }
    if (typeof ca !== 'string' || !ca.trim()) throw reject();
    (dependencies.validateCa || ((value) => tls.createSecureContext({ ca: value, minVersion: 'TLSv1.2' })))(ca);
  } catch { throw reject(); }
  finally { if (fd !== undefined) { try { closeFile(fd); } catch { /* cleanup only */ } } }

  return {
    host, port, database, user, password: env.DB_PRODUCTION_MIGRATION_PASSWORD, expectedAccount,
    ssl: { ca, rejectUnauthorized: true, verifyIdentity: true, servername: host, minVersion: 'TLSv1.2' },
  };
}

module.exports = { parseProductionMigrationConfig };
