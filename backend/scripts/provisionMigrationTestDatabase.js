// Provisions only the fixed local MariaDB migration-test target.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');
const { parseMigrationTestConfig } = require('../config/migrationDatabase');

const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, '.env.migration-test');
const SOCKET = '/run/mysqld/mysqld.sock';
const CLIENT = '/usr/bin/mariadb';
const TARGET = Object.freeze({ database: 'project_management_migration_test', user: 'mecha_migration_test', host: '127.0.0.1', port: 3306, charset: 'utf8mb4', collation: 'utf8mb4_unicode_ci' });
const PRIVILEGES = Object.freeze(['CREATE', 'ALTER', 'INDEX', 'REFERENCES']);

function parseGrantStatement(value) {
  if (typeof value !== 'string') return null;
  let statement = value.trim().replace(/;$/, '').replace(/\s+/g, ' ');
  const hasPasswordVerifier = /\s+IDENTIFIED\s+BY\s+PASSWORD\s+'[A-F0-9*]+'$/i.test(statement);
  if (hasPasswordVerifier) statement = statement.replace(/\s+IDENTIFIED\s+BY\s+PASSWORD\s+'[A-F0-9*]+'$/i, '');
  const match = statement.match(/^GRANT\s+([A-Z][A-Z _,]*?)\s+ON\s+([\x60']?[^\x60'\s]+[\x60']?\.\*|\*\.\*)\s+TO\s+([\x60']?[^\x60'\s]+[\x60']?)@([\x60']?[^\x60'\s]+[\x60']?)(\s+WITH\s+GRANT\s+OPTION)?$/i);
  if (!match) return null;
  const privileges = match[1].split(',').map((privilege) => privilege.trim().toUpperCase());
  if (privileges.some((privilege) => !/^[A-Z][A-Z ]*$/.test(privilege)) || new Set(privileges).size !== privileges.length) return null;
  const identifier = (part) => part.replace(/^['\x60]|['\x60]$/g, '');
  return { privileges: privileges.sort(), scope: match[2].replace(/\s+/g, '').replace(/['\x60]/g, '').toLowerCase(), user: identifier(match[3]), host: identifier(match[4]), grantOption: Boolean(match[5]) };
}

function exactMigrationTestGrants(rows) {
  if (!Array.isArray(rows) || rows.length !== 2) return false;
  const parsed = rows.map((row) => parseGrantStatement(row && Object.values(row)[0]));
  if (parsed.some((grant) => !grant || grant.grantOption || grant.user !== TARGET.user || grant.host !== TARGET.host)) return false;
  const expected = [
    { privileges: ['USAGE'], scope: '*.*' },
    { privileges: [...PRIVILEGES].sort(), scope: TARGET.database.toLowerCase() + '.*' },
  ];
  return expected.every((want) => parsed.some((got) => got.scope === want.scope && got.privileges.length === want.privileges.length && got.privileges.every((privilege, index) => privilege === want.privileges[index])));
}

function failure(code) {
  const error = new Error('Migration-test provisioning stopped safely');
  error.code = code;
  return error;
}

function assertRoot(geteuid = process.geteuid) {
  if (typeof geteuid !== 'function' || geteuid() !== 0) throw failure('ROOT_SOCKET_AUTH_REQUIRED');
}

function sqlString(value) {
  if (typeof value !== 'string') throw failure('SQL_VALUE_INVALID');
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\u0000/g, '\\0').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u001a/g, '\\Z')}'`;
}

function makePassword(randomBytes = crypto.randomBytes) {
  return randomBytes(48).toString('hex');
}

function validateTargets(target = TARGET, configPath = CONFIG_PATH) {
  if (target.database !== TARGET.database || target.user !== TARGET.user || target.host !== TARGET.host || target.port !== TARGET.port) throw failure('TARGET_REJECTED');
  if (path.resolve(configPath) !== CONFIG_PATH) throw failure('CONFIG_TARGET_REJECTED');
}

function callerIdentity(env = process.env, getuid = process.getuid, passwd = fs.readFileSync('/etc/passwd', 'utf8')) {
  if (typeof getuid !== 'function') throw failure('CALLER_IDENTITY_INVALID');
  if (getuid() !== 0) throw failure('ROOT_SOCKET_AUTH_REQUIRED');
  const uidText = env.SUDO_UID;
  const user = env.SUDO_USER;
  if (typeof uidText !== 'string' || !/^[1-9]\d*$/.test(uidText) || !Number.isSafeInteger(Number(uidText)) || typeof user !== 'string' || !/^[a-z_][a-z0-9_-]*[$]?$/.test(user)) throw failure('CALLER_IDENTITY_INVALID');
  const rows = passwd.split('\n').filter((line) => { const fields = line.split(':'); return fields[0] === user && fields[2] === uidText; });
  if (rows.length !== 1) throw failure('CALLER_IDENTITY_INVALID');
  const fields = rows[0].split(':');
  return { uid: Number(uidText), gid: Number(fields[3]) };
}

function checkDirectory(stat, expectedUid) {
  const directory = stat(ROOT);
  if (!directory.isDirectory() || directory.isSymbolicLink() || directory.uid !== expectedUid || (directory.mode & 0o022) !== 0) throw failure('CONFIG_DIRECTORY_UNSAFE');
  return true;
}

function assertConfigAbsent(stat = fs.lstatSync) {
  try {
    stat(CONFIG_PATH);
    throw failure('CONFIG_FILE_ALREADY_EXISTS');
  } catch (error) {
    if (error.code === 'CONFIG_FILE_ALREADY_EXISTS') throw error;
    if (error.code !== 'ENOENT') throw failure('CONFIG_PATH_UNSAFE');
  }
}

function parsePreflightOutput(text) {
  const rows = text.trim().split(/\r?\n/);
  if (rows.length !== 1 || !/^[01]\t[01]\t[01]\t[01]\t[01]\t[01]\t[01]$/.test(rows[0])) throw failure('PREFLIGHT_UNVERIFIED');
  const [isRoot, databaseExists, accountExists, generalLog, binaryLog, slowLog, auditPlugin] = rows[0].split('\t').map(Number);
  if (!isRoot) throw failure('DBA_IDENTITY_MISMATCH');
  if (databaseExists || accountExists) throw failure('OBJECT_ALREADY_EXISTS');
  if (generalLog || binaryLog || slowLog || auditPlugin) throw failure('SQL_LOGGING_ENABLED');
  return true;
}

function preflightSql() {
  return `SELECT CURRENT_USER() = 'root@localhost', (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=${sqlString(TARGET.database)}), (SELECT COUNT(*) FROM mysql.global_priv WHERE User=${sqlString(TARGET.user)} AND Host=${sqlString(TARGET.host)}), @@GLOBAL.general_log, @@GLOBAL.log_bin, @@GLOBAL.slow_query_log, EXISTS(SELECT 1 FROM information_schema.PLUGINS WHERE PLUGIN_NAME='SERVER_AUDIT' AND PLUGIN_STATUS='ACTIVE');\n`;
}

function provisionSql(password) {
  return [
    `CREATE DATABASE \`${TARGET.database}\` CHARACTER SET ${TARGET.charset} COLLATE ${TARGET.collation};`,
    `CREATE USER '${TARGET.user}'@'${TARGET.host}' IDENTIFIED BY ${sqlString(password)};`,
    `GRANT ${PRIVILEGES.join(', ')} ON \`${TARGET.database}\`.* TO '${TARGET.user}'@'${TARGET.host}';`,
    "SELECT CURRENT_USER() = 'root@localhost';",
  ].join('\n') + '\n';
}

function runLocalClient(sql, options = {}) {
  const spawnFn = options.spawn || spawn;
  return new Promise((resolve, reject) => {
    const child = spawnFn(CLIENT, ['--no-defaults', '--protocol=socket', `--socket=${SOCKET}`, '--user=root', '--batch', '--skip-column-names', '--raw', '--unbuffered'], { stdio: ['pipe', 'pipe', 'ignore'], shell: false, env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
    let stdout = '';
    let settled = false;
    const finishError = () => { if (!settled) { settled = true; reject(failure('LOCAL_CLIENT_FAILED')); } };
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.on('error', finishError);
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (code !== 0) reject(failure('LOCAL_CLIENT_FAILED'));
      else resolve(stdout);
    });
    child.stdin.on('error', finishError);
    child.stdin.end(sql);
  });
}

function runProvisioningClient(password, options = {}) {
  const spawnFn = options.spawn || spawn;
  return new Promise((resolve, reject) => {
    const child = spawnFn(CLIENT, ['--no-defaults', '--protocol=socket', `--socket=${SOCKET}`, '--user=root', '--batch', '--skip-column-names', '--raw', '--unbuffered'], { stdio: ['pipe', 'pipe', 'ignore'], shell: false, env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
    let stdout = '';
    let consumed = 0;
    let gatePassed = false;
    let settled = false;
    const rejectSafe = () => { if (!settled) { settled = true; reject(failure(gatePassed ? 'PROVISION_OUTCOME_AMBIGUOUS' : 'PROVISION_PRECHECK_FAILED')); } };
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const lineEnd = stdout.indexOf('\n', consumed);
      if (!gatePassed && lineEnd >= 0) {
        const gate = stdout.slice(consumed, lineEnd).replace(/\r$/, '');
        consumed = lineEnd + 1;
        try {
          parsePreflightOutput(gate);
          gatePassed = true;
          child.stdin.write(provisionSql(password));
          child.stdin.end();
        } catch {
          settled = true;
          child.stdin.destroy();
          reject(failure('PROVISION_PRECHECK_FAILED'));
        }
      }
    });
    child.on('error', rejectSafe);
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (!gatePassed || code !== 0 || !/(?:^|\n)1\s*$/.test(stdout.slice(consumed))) reject(failure(gatePassed ? 'PROVISION_OUTCOME_AMBIGUOUS' : 'PROVISION_PRECHECK_FAILED'));
      else resolve(true);
    });
    child.stdin.on('error', rejectSafe);
    child.stdin.write(preflightSql());
  });
}

async function createRecoveryFile(contents, owner, options = {}) {
  const randomBytes = options.randomBytes || crypto.randomBytes;
  const open = options.open || fs.promises.open;
  const tempPath = path.join(ROOT, `.env.migration-test.provision-${randomBytes(12).toString('hex')}.recovery`);
  const handle = await open(tempPath, 'wx', 0o600);
  try {
    await handle.writeFile(contents, 'utf8');
    await handle.chown(owner.uid, owner.gid);
    await handle.chmod(0o600);
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => {});
    await (options.unlink || fs.promises.unlink)(tempPath).catch(() => {});
    throw failure('RECOVERY_FILE_PREP_FAILED');
  }
  await handle.close();
  return tempPath;
}

async function publishConfig(recoveryPath, owner, options = {}) {
  const stat = options.lstat || fs.lstatSync;
  const link = options.link || fs.promises.link;
  const unlink = options.unlink || fs.promises.unlink;
  checkDirectory(stat, owner.uid);
  assertConfigAbsent(stat);
  const staged = stat(recoveryPath);
  if (!staged.isFile() || staged.isSymbolicLink() || staged.nlink !== 1 || staged.uid !== owner.uid || (staged.mode & 0o777) !== 0o600) throw failure('RECOVERY_FILE_UNSAFE');
  await link(recoveryPath, CONFIG_PATH);
  await unlink(recoveryPath);
}

async function verifyProvisioned(password, options = {}) {
  let connection;
  const result = (ok, category, connectionEstablished = Boolean(connection)) => ({ ok, category, metadata: { transport: 'tcp_ipv4_loopback', connectionEstablished } });
  try {
    try {
      connection = await (options.createConnection || mysql.createConnection)({ host: TARGET.host, port: TARGET.port, user: TARGET.user, password, database: TARGET.database, multipleStatements: false });
    } catch {
      return result(false, 'tcp_connection_failed', false);
    }
    let rows;
    try {
      [rows] = await connection.query('SELECT CURRENT_USER() AS account, DATABASE() AS database_name');
    } catch {
      return result(false, 'verification_error');
    }
    if (rows?.[0]?.account !== `${TARGET.user}@${TARGET.host}`) return result(false, 'account_identity_mismatch');
    if (rows[0].database_name !== TARGET.database) return result(false, 'database_mismatch');

    let grants;
    try {
      [grants] = await connection.query('SHOW GRANTS');
    } catch {
      return result(false, 'verification_error');
    }
    if (!exactMigrationTestGrants(grants)) return result(false, 'grants_mismatch');

    try {
      await connection.query('USE `project_management_dev`');
      return result(false, 'development_access_unexpected');
    } catch (error) {
      if (error?.code !== 'ER_DBACCESS_DENIED_ERROR' && error?.errno !== 1044) return result(false, 'development_access_unexpected');
    }
    try {
      [rows] = await connection.query('SELECT CURRENT_USER() AS account, DATABASE() AS database_name');
    } catch {
      return result(false, 'verification_error');
    }
    if (rows?.[0]?.account !== `${TARGET.user}@${TARGET.host}`) return result(false, 'account_identity_mismatch');
    if (rows[0].database_name !== TARGET.database) return result(false, 'database_mismatch');
    return result(true, 'verified');
  } catch {
    return result(false, 'verification_error');
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}

async function run(options = {}) {
  const mode = options.mode || 'dry-run';
  if (!['dry-run', 'provision'].includes(mode)) throw failure('MODE_INVALID');
  validateTargets(options.target || TARGET, options.configPath || CONFIG_PATH);
  assertRoot(options.geteuid || process.geteuid);
  const owner = options.owner || callerIdentity(options.env || process.env, options.getuid || process.getuid, options.passwdContents);
  const stat = options.lstat || fs.lstatSync;
  checkDirectory(stat, owner.uid);
  assertConfigAbsent(stat);
  const preflight = await (options.runSql || runLocalClient)(preflightSql(), options);
  parsePreflightOutput(preflight);
  if (mode === 'dry-run') return { ok: true, state: 'dry_run_clear' };

  const password = makePassword(options.randomBytes);
  const contents = [
    `DB_MIGRATION_TEST_HOST=${TARGET.host}`,
    `DB_MIGRATION_TEST_PORT=${TARGET.port}`,
    `DB_MIGRATION_TEST_NAME=${TARGET.database}`,
    `DB_MIGRATION_TEST_USER=${TARGET.user}`,
    `DB_MIGRATION_TEST_PASSWORD=${password}`,
    '',
  ].join('\n');
  parseMigrationTestConfig(dotenv.parse(contents));
  const recoveryPath = await (options.createRecoveryFile || createRecoveryFile)(contents, owner, options);
  let provisionStarted = false;
  try {
    provisionStarted = true;
    await (options.runProvisioning || runProvisioningClient)(password, options);
    await (options.publishConfig || publishConfig)(recoveryPath, owner, options);
  } catch {
    if (provisionStarted) return { ok: false, state: 'provision_outcome_ambiguous', recoveryPath: path.basename(recoveryPath) };
    return { ok: false, state: 'provision_not_started' };
  }
  const verification = await (options.verifyProvisioned || verifyProvisioned)(password, options);
  return { ok: verification.ok, state: verification.ok ? 'provisioned_and_verified' : 'provisioned_verification_failed', verificationCategory: verification.category, verificationMetadata: verification.metadata };
}

async function cli(argv = process.argv.slice(2)) {
  const mode = argv.length === 0 ? 'dry-run' : argv.length === 1 && argv[0] === '--provision' ? 'provision' : null;
  if (!mode) throw failure('USAGE');
  const result = await run({ mode });
  console.log(result.ok ? (mode === 'dry-run' ? 'Dry-run checks passed; no changes made.' : 'Test database provisioned and verified.') : `Provisioning stopped: ${result.state}${result.verificationCategory ? ` (${result.verificationCategory})` : ''}${result.recoveryPath ? `; retain and manually reconcile ${result.recoveryPath}` : ''}`);
  return result.ok;
}

if (require.main === module) cli().then((ok) => { if (!ok) process.exitCode = 1; }).catch((error) => {
  console.error(`Migration-test provisioning stopped (${error?.code || 'SAFE_FAILURE'}).`);
  process.exitCode = 1;
});

module.exports = { TARGET, PRIVILEGES, CONFIG_PATH, parseGrantStatement, exactMigrationTestGrants, checkDirectory, sqlString, makePassword, validateTargets, callerIdentity, parsePreflightOutput, preflightSql, provisionSql, runLocalClient, runProvisioningClient, createRecoveryFile, publishConfig, verifyProvisioned, run };
