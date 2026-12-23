// Rotates only the local development migration account and synchronizes its ignored config.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const mysql = require('mysql2/promise');
const { parseMigrationConfig } = require('../config/migrationDatabase');

const CONFIG_PATH = path.resolve(__dirname, '..', '.env.migration');
const BACKEND_DIR = path.resolve(__dirname, '..');
const DBA_SOCKET = '/run/mysqld/mysqld.sock';
const TARGET = Object.freeze({ account: 'mecha_dev_migrator', accountHost: '127.0.0.1', host: '127.0.0.1', port: 3306, database: 'project_management_dev' });
const PASSWORD_KEY = 'DB_MIGRATION_PASSWORD';

function assertPrivilegedIdentity(geteuid = process.geteuid) {
  if (typeof geteuid !== 'function' || geteuid() !== 0) throw fail('ROOT_SOCKET_AUTH_REQUIRED');
}

function invokingIdentity(env = process.env, getuid = process.getuid, passwdContents = fs.readFileSync('/etc/passwd', 'utf8')) {
  if (typeof getuid !== 'function') throw fail('INVOKING_IDENTITY_INVALID');
  const effectiveUid = getuid();
  if (effectiveUid !== 0) return { uid: effectiveUid, username: null };
  const uidText = env.SUDO_UID;
  const username = env.SUDO_USER;
  if (typeof uidText !== 'string' || !/^[1-9]\d*$/.test(uidText) || !Number.isSafeInteger(Number(uidText))
      || typeof username !== 'string' || !/^[a-z_][a-z0-9_-]*[$]?$/.test(username)) throw fail('SUDO_IDENTITY_INVALID');
  const matchingUsers = passwdContents.split('\n').filter((line) => {
    const fields = line.split(':');
    return fields[0] === username && fields[2] === uidText;
  });
  if (matchingUsers.length !== 1) throw fail('SUDO_IDENTITY_INVALID');
  return { uid: Number(uidText), username };
}

function escapeSqlString(value) {
  if (typeof value !== 'string') throw fail('PASSWORD_INVALID');
  const escaped = value.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\u0000/g, '\\0').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u001a/g, '\\Z');
  return "'" + escaped + "'";
}

function fail(code) {
  const error = new Error('Migration credential rotation stopped safely');
  error.code = code;
  return error;
}

function generatePassword(randomBytes = crypto.randomBytes) {
  return randomBytes(48).toString('hex');
}

function validateFileTarget(configPath) {
  if (path.resolve(configPath) !== CONFIG_PATH) throw fail('CONFIG_TARGET_REJECTED');
}

function inspectConfigFile(filePath, stat = fs.lstatSync, uid = process.getuid()) {
  if (path.resolve(filePath) !== CONFIG_PATH) throw fail('CONFIG_TARGET_REJECTED');
  const directory = stat(BACKEND_DIR);
  const file = stat(filePath);
  if (directory.isSymbolicLink() || !directory.isDirectory() || directory.uid !== uid || (directory.mode & 0o022) !== 0) throw fail('CONFIG_DIRECTORY_UNSAFE');
  if (file.isSymbolicLink() || !file.isFile() || file.nlink !== 1 || file.uid !== uid || (file.mode & 0o777) !== 0o600) throw fail('CONFIG_FILE_UNSAFE');
  return file;
}

function readSecureConfig(filePath = CONFIG_PATH, expectedUid = invokingIdentity().uid) {
  const current = inspectConfigFile(filePath, fs.lstatSync, expectedUid);
  const descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(descriptor);
    if (opened.dev !== current.dev || opened.ino !== current.ino || opened.uid !== current.uid || (opened.mode & 0o777) !== 0o600) throw fail('CONFIG_CHANGED_DURING_READ');
    return fs.readFileSync(descriptor, 'utf8');
  } finally {
    fs.closeSync(descriptor);
  }
}

function replacePasswordConfig(contents, password) {
  const lines = contents.split(/(?<=\n)/);
  const matches = lines.filter((line) => /^DB_MIGRATION_PASSWORD\s*=/.test(line));
  if (matches.length !== 1) throw fail(matches.length ? 'CONFIG_DUPLICATE_PASSWORD_KEY' : 'CONFIG_PASSWORD_KEY_MISSING');
  const updated = lines.map((line) => /^DB_MIGRATION_PASSWORD\s*=/.test(line)
    ? `DB_MIGRATION_PASSWORD=${password}${line.endsWith('\r\n') ? '\r\n' : line.endsWith('\n') ? '\n' : ''}`
    : line).join('');
  const values = dotenv.parse(updated);
  if (values.DB_MIGRATION_PASSWORD !== password) throw fail('CONFIG_VALIDATION_FAILED');
  parseMigrationConfig(values);
  return updated;
}

function hiddenPrompt(question, io = {}) {
  const input = io.input || process.stdin;
  const output = io.output || process.stderr;
  if (!input.isTTY || typeof input.setRawMode !== 'function') return Promise.reject(fail('INTERACTIVE_TTY_REQUIRED'));
  output.write(question);
  return new Promise((resolve, reject) => {
    let value = '';
    const onData = (chunk) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') {
          cleanup(); reject(fail('CANCELLED')); return;
        }
        if (character === '\r' || character === '\n') {
          cleanup(); output.write('\n'); resolve(value); return;
        }
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1);
        else if (character >= ' ' && character <= '~') value += character;
      }
    };
    const cleanup = () => { input.off('data', onData); input.setRawMode(false); input.pause(); };
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
  });
}

async function writeTempFile(contents, options = {}) {
  const randomBytes = options.randomBytes || crypto.randomBytes;
  const open = options.open || fs.promises.open;
  const tempPath = path.join(BACKEND_DIR, `.env.migration.rotate-${randomBytes(12).toString('hex')}.tmp`);
  const handle = await open(tempPath, 'wx', 0o600);
  try {
    await handle.writeFile(contents, { encoding: 'utf8', mode: 0o600 });
    if (options.ownerUid !== undefined && options.ownerGid !== undefined) await handle.chown(options.ownerUid, options.ownerGid);
    await handle.chmod(0o600);
    await handle.sync();
  } finally {
    await handle.close();
  }
  return tempPath;
}

function readSecureTempConfig(tempPath) {
  const resolved = path.resolve(tempPath);
  if (path.dirname(resolved) !== BACKEND_DIR || !/^\.env\.migration\.rotate-[a-f0-9]+\.tmp$/.test(path.basename(resolved))) throw fail('TEMP_TARGET_REJECTED');
  const before = fs.lstatSync(resolved);
  if (before.isSymbolicLink() || !before.isFile() || before.nlink !== 1 || before.uid !== invokingIdentity().uid || (before.mode & 0o777) !== 0o600) throw fail('TEMP_FILE_UNSAFE');
  const descriptor = fs.openSync(resolved, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  let contents;
  try {
    const opened = fs.fstatSync(descriptor);
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.uid !== before.uid || (opened.mode & 0o777) !== 0o600) throw fail('TEMP_FILE_CHANGED');
    contents = fs.readFileSync(descriptor, 'utf8');
  } finally {
    fs.closeSync(descriptor);
  }
  return parseMigrationConfig(dotenv.parse(contents));
}

async function publishTempFile(tempPath, originalStat, options = {}) {
  const stat = options.lstat || fs.lstatSync;
  const rename = options.rename || fs.promises.rename;
  const current = stat(CONFIG_PATH);
  const temp = stat(tempPath);
  if (!temp.isFile() || temp.isSymbolicLink() || temp.uid !== originalStat.uid || temp.nlink !== 1 || (temp.mode & 0o777) !== 0o600) throw fail('TEMP_FILE_UNSAFE');
  if (current.dev !== originalStat.dev || current.ino !== originalStat.ino || current.uid !== originalStat.uid || (current.mode & 0o777) !== 0o600 || current.isSymbolicLink()) throw fail('CONFIG_CHANGED_DURING_ROTATION');
  await rename(tempPath, CONFIG_PATH);
}

async function verifyRotatedAccount(password, options = {}) {
  let connection;
  try {
    connection = await (options.createConnection || mysql.createConnection)({
      host: TARGET.host, port: TARGET.port, user: TARGET.account, password,
      database: TARGET.database, multipleStatements: false,
    });
    const [rows] = await connection.query('SELECT CURRENT_USER() AS authenticated_account, DATABASE() AS selected_database');
    return rows?.[0]?.authenticated_account === `${TARGET.account}@${TARGET.accountHost}`
      && rows[0].selected_database === TARGET.database;
  } catch {
    return false;
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}

async function run(options = {}) {
  const configPath = options.configPath || CONFIG_PATH;
  validateFileTarget(configPath);
  const dryRun = options.mode === 'dry-run';
  if (!dryRun && options.mode !== 'rotate') throw fail('EXPLICIT_MODE_REQUIRED');
  assertPrivilegedIdentity(options.geteuid || process.geteuid);
  const caller = options.invokingIdentity || invokingIdentity();
  const originalStat = inspectConfigFile(CONFIG_PATH, options.lstat || fs.lstatSync, caller.uid);
  const original = options.readConfig ? options.readConfig() : readSecureConfig(CONFIG_PATH, caller.uid);
  const currentConfig = parseMigrationConfig(dotenv.parse(original));
  if (currentConfig.host !== TARGET.host || currentConfig.port !== TARGET.port || currentConfig.database !== TARGET.database || currentConfig.user !== TARGET.account) throw fail('EXISTING_TARGET_MISMATCH');
  if (dryRun) return { ok: true, state: 'dry_run_validated' };
  if (!options.confirmed) throw fail('EXPLICIT_CONFIRMATION_REQUIRED');

  const password = generatePassword(options.randomBytes);
  const nextContents = replacePasswordConfig(original, password);
  let dba;
  let tempPath;
  let databaseRotated = false;
  let alterMayHaveReached = false;
  try {
    dba = await (options.createDbaConnection || mysql.createConnection)({
      socketPath: DBA_SOCKET, user: 'root', database: TARGET.database, multipleStatements: false,
    });
    const [identityRows] = await dba.query('SELECT CURRENT_USER() AS authenticated_account');
    if (identityRows?.[0]?.authenticated_account !== 'root@localhost') throw fail('DBA_IDENTITY_MISMATCH');
    tempPath = await (options.writeTempFile || writeTempFile)(nextContents, { ...options, ownerUid: originalStat.uid, ownerGid: originalStat.gid });
    const stagedConfig = options.readTempConfig ? options.readTempConfig(tempPath) : readSecureTempConfig(tempPath);
    if (stagedConfig.password !== password) throw fail('TEMP_CONFIG_MISMATCH');
    const alterSql = `ALTER USER '${TARGET.account}'@'${TARGET.accountHost}' IDENTIFIED BY ${escapeSqlString(password)}`;
    alterMayHaveReached = true;
    await dba.query(alterSql);
    databaseRotated = true;
    const publishConfig = options.readTempConfig ? options.readTempConfig(tempPath) : readSecureTempConfig(tempPath);
    if (publishConfig.password !== password) throw fail('TEMP_CONFIG_MISMATCH');
    await (options.publishTempFile || publishTempFile)(tempPath, originalStat, options);
    tempPath = undefined;
  } catch {
    if (alterMayHaveReached) return { ok: false, state: databaseRotated ? 'database_rotated_config_not_published' : 'alter_outcome_ambiguous', recoveryPath: path.basename(tempPath || CONFIG_PATH) };
    if (tempPath) await (options.unlink || fs.promises.unlink)(tempPath).catch(() => {});
    return { ok: false, state: 'rotation_not_completed' };
  } finally {
    if (dba) await dba.end().catch(() => {});
  }

  const synchronizedContents = options.readConfig ? options.readConfig() : readSecureConfig(CONFIG_PATH);
  const synchronizedConfig = parseMigrationConfig(dotenv.parse(synchronizedContents));
  const verified = await verifyRotatedAccount(synchronizedConfig.password, options);
  return { ok: verified, state: verified ? 'rotation_and_sync_verified' : 'rotation_published_verification_failed' };
}

async function cli(argv = process.argv.slice(2)) {
  if (argv.length === 1 && argv[0] === '--dry-run') {
    const result = await run({ mode: 'dry-run' });
    console.log(result.state === 'dry_run_validated' ? 'Dry run passed; no database changes made.' : 'Dry run failed.');
    return result.ok;
  }
  if (argv.length === 1 && argv[0] === '--verify') {
    assertPrivilegedIdentity();
    const config = parseMigrationConfig(dotenv.parse(readSecureConfig(CONFIG_PATH)));
    const ok = await verifyRotatedAccount(config.password);
    console.log(ok ? 'Credential verification passed.' : 'Credential verification failed.');
    return ok;
  }
  if (argv.length === 1 && argv[0] === '--rotate') {
    const result = await run({ mode: 'rotate', confirmed: true });
    console.log(result.ok ? 'Migration credential rotation verified.' : result.recoveryPath ? `Rotation stopped: ${result.state}; do not rerun. Ask the local DBA to atomically publish the retained secure recovery file to backend/.env.migration, then run --verify.` : `Rotation stopped: ${result.state}`);
    return result.ok;
  }
  throw fail('USAGE');
}

if (require.main === module) {
  cli().then((ok) => { if (!ok) process.exitCode = 1; }).catch((error) => {
    console.error(`Migration credential helper stopped (${error?.code || 'SAFE_FAILURE'}).`);
    process.exitCode = 1;
  });
}

module.exports = { TARGET, CONFIG_PATH, generatePassword, validateFileTarget, inspectConfigFile, readSecureConfig, replacePasswordConfig, escapeSqlString, assertPrivilegedIdentity, invokingIdentity, writeTempFile, readSecureTempConfig, publishTempFile, verifyRotatedAccount, run };
