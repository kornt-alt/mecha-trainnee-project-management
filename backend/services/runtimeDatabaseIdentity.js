// Validates the API runtime pool identity without exposing database metadata.
'use strict';
const IDENTITY_QUERY = 'SELECT CURRENT_USER() AS currentUser, USER() AS connectedUser, DATABASE() AS databaseName, @@hostname AS hostname, @@bind_address AS bindAddress, @@port AS port';
const EXPECTED = Object.freeze({ databaseName: 'project_management_dev', currentUser: 'mecha_dev_app@127.0.0.1', hostname: 'kie', bindAddress: '127.0.0.1', port: 3306, host: '127.0.0.1', configuredPort: 3306 });
function fail(code) { const error = new Error(code); error.code = code; return error; }

const RUNTIME_IDENTITY_QUERY = 'SELECT CURRENT_USER() AS currentUser, DATABASE() AS databaseName';
function parseAccountName(value) {
  if (typeof value !== 'string') return null;
  const separator = value.lastIndexOf('@');
  if (separator < 1 || separator === value.length - 1) return null;
  const username = value.slice(0, separator);
  const host = value.slice(separator + 1);
  if (!/^[A-Za-z0-9_]{1,64}$/.test(username) || !/^[A-Za-z0-9_.:%-]{1,255}$/.test(host)) return null;
  return { username, host };
}
function runtimeIdentityFailure() { const error = new Error('DB_IDENTITY_CHECK_FAILED'); error.code = 'DB_IDENTITY_CHECK_FAILED'; return error; }
async function validateRuntimeConnectionIdentity(connection, config) {
  try {
    if (!connection || typeof connection.query !== 'function' || !config) throw runtimeIdentityFailure();
    const [rows] = await connection.query(RUNTIME_IDENTITY_QUERY);
    const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    const account = parseAccountName(row?.currentUser);
    const expectedUser = config.DB_RUNTIME_MODE === 'production' ? 'mecha_runtime_app' : config.user;
    const expectedDatabase = config.database;
    if (!account || account.username !== expectedUser || row.databaseName !== expectedDatabase) throw runtimeIdentityFailure();
    return true;
  } catch {
    throw runtimeIdentityFailure();
  }
}

function mapRuntimeIdentityConfig(env) {
  if (!env || typeof env !== 'object') throw fail('IDENTITY_DIAGNOSTIC_CONFIGURATION_INVALID');
  return { host: env.DB_HOST, port: env.DB_PORT, database: env.DB_NAME, user: env.DB_USER };
}
async function validateRuntimeDatabaseIdentity({ pool, config } = {}) {
  if (!pool || typeof pool.getConnection !== 'function' || !config) throw fail('IDENTITY_DIAGNOSTIC_CONFIGURATION_INVALID');
  let connection;
  try {
    if (config.host !== EXPECTED.host || !Number.isInteger(Number(config.port)) || Number(config.port) !== EXPECTED.configuredPort || config.database !== EXPECTED.databaseName || config.user !== 'mecha_dev_app' || config.socketPath) throw fail('IDENTITY_CONFIGURATION_MISMATCH');
    connection = await pool.getConnection();
    const [result] = await connection.query(IDENTITY_QUERY);
    const row = Array.isArray(result) ? result[0] : null;
    const userAt = typeof row?.connectedUser === 'string' ? row.connectedUser.lastIndexOf('@') : -1;
    const connectedUsername = userAt > 0 ? row.connectedUser.slice(0, userAt) : '';
    const connectedHost = userAt > 0 ? row.connectedUser.slice(userAt + 1) : '';
    const connectedUserMatches = connectedUsername === config.user && (connectedHost === '127.0.0.1' || connectedHost === 'localhost');
    const checks = { connectionAvailable: true, databaseMatches: row?.databaseName === EXPECTED.databaseName, principalMatches: row?.currentUser === EXPECTED.currentUser, serverHostMatches: row?.hostname === EXPECTED.hostname, bindAddressMatches: row?.bindAddress === EXPECTED.bindAddress, portMatches: Number(row?.port) === EXPECTED.port && row?.port !== null && row?.port !== undefined, configuredTcpMatches: true, connectedUserMatches };
    return { ...checks, overallPass: Object.values(checks).every(Boolean) };
  } catch (error) { if (error.code === 'IDENTITY_CONFIGURATION_MISMATCH' || error.code === 'IDENTITY_DIAGNOSTIC_CONFIGURATION_INVALID') throw error; throw fail('IDENTITY_DIAGNOSTIC_FAILED'); }
  finally { connection?.release(); }
}
module.exports = { IDENTITY_QUERY, EXPECTED, RUNTIME_IDENTITY_QUERY, parseAccountName, validateRuntimeConnectionIdentity, mapRuntimeIdentityConfig, validateRuntimeDatabaseIdentity };
