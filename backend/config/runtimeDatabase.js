// Resolves explicitly separated local and production runtime database configurations.
'use strict';

const fs = require('node:fs');
const tls = require('node:tls');
const { validateDatabaseTarget } = require('./databaseTarget');

function resolveRuntimeDatabaseConfig(env, dependencies = {}) {
  const openFile = dependencies.openFile || fs.openSync;
  const fstat = dependencies.fstat || fs.fstatSync;
  const readFile = dependencies.readFile || fs.readFileSync;
  const closeFile = dependencies.closeFile || fs.closeSync;
  const createSecureContext = dependencies.createSecureContext || tls.createSecureContext;
  if (!env || typeof env !== 'object') throw reject();
  const mode = env.DB_RUNTIME_MODE || 'development';
  if (mode === 'development') {
    const port = validateDatabaseTarget({ host: env.DB_HOST, port: env.DB_PORT, database: env.DB_NAME, user: env.DB_USER }, 'runtime');
    return { host: env.DB_HOST, port, database: env.DB_NAME, user: env.DB_USER, password: env.DB_PASSWORD || '', charset: 'utf8mb4_unicode_ci' };
  }
  if (mode !== 'production') throw reject();

  const target = {
    host: env.DB_PRODUCTION_HOST,
    port: env.DB_PRODUCTION_PORT,
    database: env.DB_PRODUCTION_NAME,
    user: env.DB_PRODUCTION_USER,
    password: env.DB_PRODUCTION_PASSWORD,
    tlsCa: env.DB_PRODUCTION_TLS_CA,
    tlsVerify: env.DB_PRODUCTION_TLS_VERIFY,
  };
  const port = validateDatabaseTarget(target, 'productionRuntime');
  let ca;
  let certificateFd;
  try {
    const noFollow = fs.constants.O_NOFOLLOW;
    if (!Number.isInteger(noFollow)) throw reject();
    certificateFd = openFile(target.tlsCa, fs.constants.O_RDONLY | noFollow);
    const metadata = fstat(certificateFd);
    if (!metadata.isFile() || metadata.size < 1 || metadata.size > 1048576
      || (metadata.mode & 0o022) !== 0 || (metadata.uid !== 0 && metadata.uid !== process.geteuid?.())) throw reject();
    ca = readFile(certificateFd, 'utf8');
    if (typeof ca !== 'string' || !ca.trim()) throw reject();
    createSecureContext({ ca, minVersion: 'TLSv1.2' });
  } catch { throw reject(); }
  finally { if (certificateFd !== undefined) { try { closeFile(certificateFd); } catch { /* ignore file cleanup details */ } } }
  return {
    host: target.host, port, database: target.database, user: target.user,
    password: target.password, charset: 'utf8mb4_unicode_ci',
    ssl: { ca, rejectUnauthorized: true, verifyIdentity: true, servername: target.host },
  };
}

function reject() {
  const error = new Error('Runtime database configuration is invalid');
  error.code = 'DATABASE_TARGET_REJECTED';
  return error;
}

function loadRuntimePool(env, component, poolLoader = () => require('../db/pool'), dependencies = {}) {
  if (component !== 'api' && component !== 'worker') throw new Error('Unknown runtime database component');
  const config = resolveRuntimeDatabaseConfig(env, dependencies);
  return poolLoader(config);
}

module.exports = { loadRuntimePool, resolveRuntimeDatabaseConfig };
