// Verifies the fixed local migration-test provisioning helper without database access.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const helper = require('../scripts/provisionMigrationTestDatabase');

function statLike({ uid = 1200, gid = 1200, mode = 0o40700, file = true, symlink = false, nlink = 1 } = {}) {
  return { uid, gid, mode, nlink, isDirectory: () => !file, isFile: () => file, isSymbolicLink: () => symlink };
}

function rootOptions(overrides = {}) {
  return { geteuid: () => 0, owner: { uid: 1200, gid: 1200 }, lstat: (target) => target === helper.CONFIG_PATH ? (() => { const error = new Error(); error.code = 'ENOENT'; throw error; })() : statLike({ uid: 1200, mode: 0o40755, file: false }), ...overrides };
}

test('targets and config path are fixed and reject redirects', () => {
  assert.equal(helper.TARGET.database, 'project_management_migration_test');
  assert.equal(helper.TARGET.user, 'mecha_migration_test');
  assert.throws(() => helper.validateTargets({ ...helper.TARGET, host: 'localhost' }), { code: 'TARGET_REJECTED' });
  assert.throws(() => helper.validateTargets(helper.TARGET, '/tmp/other-config'), { code: 'CONFIG_TARGET_REJECTED' });
});

test('password generation uses 48 cryptographic bytes and SQL escaping is safe', () => {
  let requested;
  const password = helper.makePassword((length) => { requested = length; return Buffer.alloc(length, 0xaf); });
  assert.equal(requested, 48);
  assert.match(password, /^[a-f0-9]{96}$/);
  assert.equal(helper.sqlString("x'\\\n\r\u0000\u001a"), "'x''\\\\\\n\\r\\0\\Z'");
});

test('caller identity requires an exact sudo UID and username passwd match', () => {
  const passwd = 'kie:x:1200:1200:Kie:/home/kie:/bin/bash\nother:x:1201:1201:Other:/home/other:/bin/bash\n';
  assert.deepEqual(helper.callerIdentity({ SUDO_UID: '1200', SUDO_USER: 'kie' }, () => 0, passwd), { uid: 1200, gid: 1200 });
  for (const env of [
    {},
    { SUDO_UID: '1200' },
    { SUDO_USER: 'kie' },
    { SUDO_UID: '1201', SUDO_USER: 'kie' },
    { SUDO_UID: '1200', SUDO_USER: 'other' },
    { SUDO_UID: '01200', SUDO_USER: 'kie' },
    { SUDO_UID: '1;id', SUDO_USER: 'kie' },
    { SUDO_UID: '1200', SUDO_USER: '../kie' },
  ]) assert.throws(() => helper.callerIdentity(env, () => 0, passwd), { code: 'CALLER_IDENTITY_INVALID' });
});

test('backend directory must belong to validated caller and retain strict metadata', () => {
  assert.equal(helper.checkDirectory(() => statLike({ uid: 1200, mode: 0o40755, file: false }), 1200), true);
  for (const stat of [
    () => statLike({ uid: 0, mode: 0o40755, file: false }),
    () => statLike({ uid: 1200, mode: 0o40775, file: false }),
    () => statLike({ uid: 1200, mode: 0o40757, file: false }),
    () => statLike({ uid: 1200, mode: 0o100755, file: true }),
    () => statLike({ uid: 1200, mode: 0o40755, file: false, symlink: true }),
  ]) assert.throws(() => helper.checkDirectory(stat, 1200), { code: 'CONFIG_DIRECTORY_UNSAFE' });
});

test('preflight requires root identity and refuses existing database or account', () => {
  assert.equal(helper.parsePreflightOutput('1\t0\t0\t0\t0\t0\t0\n'), true);
  assert.throws(() => helper.parsePreflightOutput('0\t0\t0\t0\t0\t0\t0'), { code: 'DBA_IDENTITY_MISMATCH' });
  assert.throws(() => helper.parsePreflightOutput('1\t1\t0\t0\t0\t0\t0'), { code: 'OBJECT_ALREADY_EXISTS' });
  assert.throws(() => helper.parsePreflightOutput('1\t0\t1\t0\t0\t0\t0'), { code: 'OBJECT_ALREADY_EXISTS' });
  assert.throws(() => helper.parsePreflightOutput('bad'), { code: 'PREFLIGHT_UNVERIFIED' });
});

test('SQL provisions only fixed database, account, and exact grant list', () => {
  const sql = helper.provisionSql('a'.repeat(96));
  assert.match(sql, /CREATE DATABASE `project_management_migration_test` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci/);
  assert.match(sql, /CREATE USER 'mecha_migration_test'@'127\.0\.0\.1'/);
  assert.match(sql, /GRANT CREATE, ALTER, INDEX, REFERENCES ON `project_management_migration_test`\.\*/);
  assert.doesNotMatch(sql, /project_management_dev|GRANT OPTION|ALL PRIVILEGES|DROP DATABASE/);
});

test('local client is fixed to Unix socket and transmits SQL only through stdin', async () => {
  let args;
  let input;
  await helper.runLocalClient('SELECT 1;', { spawn: (command, arguments_, options) => {
    assert.equal(command, '/usr/bin/mariadb');
    args = arguments_;
    assert.equal(options.shell, false);
    assert.deepEqual(options.stdio, ['pipe', 'pipe', 'ignore']);
    const child = new (require('node:events').EventEmitter)();
    child.stdout = new (require('node:events').EventEmitter)();
    child.stdin = { on() {}, end(text) { input = text; } };
    process.nextTick(() => { child.stdout.emit('data', Buffer.from('1\n')); child.emit('close', 0); });
    return child;
  } });
  assert(args.includes('--protocol=socket'));
  assert(args.includes('--no-defaults'));
  assert(args.some((value) => value.startsWith('--socket=')));
  assert(!args.some((value) => /password|project_management/.test(value)));
  assert.equal(input, 'SELECT 1;');
});

test('dry-run is default, checks absence, and never creates config or provisions', async () => {
  let calls = 0;
  const result = await helper.run(rootOptions({ runSql: async () => { calls += 1; return '1\t0\t0\t0\t0\t0\t0'; } }));
  assert.deepEqual(result, { ok: true, state: 'dry_run_clear' });
  assert.equal(calls, 1);
});

test('refuses unsafe directory and existing config before DBA SQL', async () => {
  await assert.rejects(helper.run(rootOptions({ lstat: (target) => target === helper.CONFIG_PATH ? (() => { const error = new Error(); error.code = 'ENOENT'; throw error; })() : statLike({ uid: 1200, mode: 0o40777, file: false }) })), { code: 'CONFIG_DIRECTORY_UNSAFE' });
  await assert.rejects(helper.run(rootOptions({ lstat: (target) => target === helper.CONFIG_PATH ? statLike({ uid: 1200, mode: 0o100600, file: true }) : statLike({ uid: 1200, mode: 0o40755, file: false }) })), { code: 'CONFIG_FILE_ALREADY_EXISTS' });
});

test('provision ambiguity retains recovery material and never retries', async () => {
  let provisionAttempts = 0;
  const opts = rootOptions({
    runSql: async () => '1\t0\t0\t0\t0\t0\t0',
    runProvisioning: async () => { provisionAttempts += 1; throw new Error('uncertain transport'); },
    createRecoveryFile: async () => '/repo/backend/.env.migration-test.provision-fixed.recovery',
    publishConfig: async () => assert.fail('must not publish after ambiguous DB result'),
  });
  const result = await helper.run({ ...opts, mode: 'provision', randomBytes: () => Buffer.alloc(48, 0xab) });
  assert.deepEqual(result, { ok: false, state: 'provision_outcome_ambiguous', recoveryPath: '.env.migration-test.provision-fixed.recovery' });
  assert.equal(provisionAttempts, 1);
});

test('provision session gates DDL on identity and absence on the same socket connection', async () => {
  let args; let input = ''; let sentDdl = false;
  await helper.runProvisioningClient('synthetic-secret', { spawn: (command, argv, spawnOptions) => {
    assert.equal(command, '/usr/bin/mariadb'); args = argv; assert.equal(argv.includes('--unbuffered'), true); assert.equal(spawnOptions.shell, false);
    const child = new (require('node:events').EventEmitter)(); child.stdout = new (require('node:events').EventEmitter)();
    child.stdin = { on() {}, write(text) { input += text; if (text.includes('CREATE DATABASE')) sentDdl = true; return true; }, end() { process.nextTick(() => { child.stdout.emit('data', Buffer.from('1\n')); child.emit('close', 0); }); }, destroy() {} };
    process.nextTick(() => child.stdout.emit('data', Buffer.from('1\t0\t0\t0\t0\t0\t0\n'))); return child;
  } });
  assert.equal(sentDdl, true); assert.match(input, /CREATE DATABASE `project_management_migration_test`/);
  assert.match(input, /SELECT CURRENT_USER\(\).*mysql\.global_priv/);
  assert.match(input, /@@GLOBAL\.general_log.*@@GLOBAL\.log_bin.*@@GLOBAL\.slow_query_log.*SERVER_AUDIT/);
  assert(!args.some((arg) => arg.includes('synthetic-secret')));
});

test('unbuffered client returns the preflight gate before stdin receives provisioning SQL', async () => {
  let input = '';
  let provisioningWasSent = false;
  await helper.runProvisioningClient('synthetic-secret', { spawn: (_command, argv) => {
    assert.ok(argv.includes('--unbuffered'));
    const child = new (require('node:events').EventEmitter)();
    child.stdout = new (require('node:events').EventEmitter)();
    child.stdin = { on() {}, write(text) { input += text; if (text.includes('CREATE DATABASE')) provisioningWasSent = true; return true; }, end() { process.nextTick(() => { child.stdout.emit('data', Buffer.from('1\n')); child.emit('close', 0); }); }, destroy() {} };
    const originalWrite = child.stdin.write;
    child.stdin.write = (text) => {
      const result = originalWrite(text);
      if (text.includes("SELECT CURRENT_USER() = 'root@localhost'")) process.nextTick(() => child.stdout.emit('data', Buffer.from('1\t0\t0\t0\t0\t0\t0\n')));
      return result;
    };
    return child;
  } });
  assert.match(input, /SELECT CURRENT_USER\(\).*mysql\.global_priv/);
  assert.equal(provisioningWasSent, true);
});

test('provision gate conflict prevents any DDL write', async () => {
  let ddlWrites = 0;
  await assert.rejects(helper.runProvisioningClient('synthetic-secret', { spawn: (_command, _args, _opts) => {
    const child = new (require('node:events').EventEmitter)(); child.stdout = new (require('node:events').EventEmitter)();
    child.stdin = { on() {}, write(text) { if (text.includes('CREATE DATABASE')) ddlWrites += 1; }, end() {}, destroy() {} };
    process.nextTick(() => child.stdout.emit('data', Buffer.from('1\t1\t0\t0\t0\t0\t0\n'))); return child;
  } }), { code: 'PROVISION_PRECHECK_FAILED' });
  assert.equal(ddlWrites, 0);
});
test('config publication uses no-replace hard-link and refuses unsafe staged files', async () => {
  let linked;
  let unlinked;
  const recovery = path.join(path.dirname(helper.CONFIG_PATH), '.env.migration-test.provision-a.recovery');
  await helper.publishConfig(recovery, { uid: 1200 }, {
    lstat: (target) => target === helper.CONFIG_PATH ? (() => { const error = new Error(); error.code = 'ENOENT'; throw error; })() : target === path.dirname(helper.CONFIG_PATH) ? statLike({ uid: 1200, mode: 0o40755, file: false }) : statLike({ uid: 1200, mode: 0o100600, file: true }),
    link: async (from, to) => { linked = [from, to]; }, unlink: async (file) => { unlinked = file; },
  });
  assert.deepEqual(linked, [recovery, helper.CONFIG_PATH]);
  assert.equal(unlinked, recovery);
});

test('post-provision verification reports sanitized categories and uses literal loopback TCP', async () => {
  const good = ["GRANT USAGE ON *.* TO 'mecha_migration_test'@'127.0.0.1'", "GRANT CREATE, ALTER, INDEX, REFERENCES ON `project_management_migration_test`.* TO 'mecha_migration_test'@'127.0.0.1'"];
  const verify = async ({ account = 'mecha_migration_test@127.0.0.1', db = 'project_management_migration_test', grants = good, devResult = 'denied', connectionError = false, queryError = false } = {}) => {
    let config;
    const connection = { query: async (sql) => {
      if (sql.startsWith('SELECT CURRENT_USER')) {
        if (queryError) throw new Error('private driver detail');
        return [[{ account, database_name: db }]];
      }
      if (sql === 'SHOW GRANTS') return [grants.map((grant, index) => ({ [`Grant ${index}`]: grant }))];
      if (sql === 'USE `project_management_dev`') {
        if (devResult === 'allowed') return [[]];
        if (devResult === 'denied') { const error = new Error('private denial detail'); error.code = 'ER_DBACCESS_DENIED_ERROR'; throw error; }
        const error = new Error('private unexpected detail'); error.code = 'ER_ACCESS_DENIED_ERROR'; throw error;
      }
      throw new Error('unexpected query');
    }, end: async () => {} };
    const result = await helper.verifyProvisioned('synthetic-secret', { createConnection: async (value) => { config = value; if (connectionError) throw new Error('private connect detail'); return connection; } });
    return { result, config };
  };
  const accepted = await verify();
  assert.deepEqual(accepted.result, { ok: true, category: 'verified', metadata: { transport: 'tcp_ipv4_loopback', connectionEstablished: true } });
  assert.deepEqual(accepted.config, { host: '127.0.0.1', port: 3306, user: 'mecha_migration_test', password: 'synthetic-secret', database: 'project_management_migration_test', multipleStatements: false });
  assert.equal(Object.hasOwn(accepted.config, 'family'), false);
  assert.equal(Object.hasOwn(accepted.config, 'socketPath'), false);
  assert.equal((await verify({ connectionError: true })).result.category, 'tcp_connection_failed');
  assert.equal((await verify({ account: 'wrong@127.0.0.1' })).result.category, 'account_identity_mismatch');
  assert.equal((await verify({ db: 'project_management_dev' })).result.category, 'database_mismatch');
  assert.equal((await verify({ grants: [...good, 'GRANT SELECT ON `project_management_dev`.* TO ...'] })).result.category, 'grants_mismatch');
  assert.equal((await verify({ grants: [good[0]] })).result.category, 'grants_mismatch');
  assert.equal((await verify({ devResult: 'allowed' })).result.category, 'development_access_unexpected');
  assert.equal((await verify({ devResult: 'other-error' })).result.category, 'development_access_unexpected');
  assert.equal((await verify({ queryError: true })).result.category, 'verification_error');
  const formatting = await verify({ grants: ["GRANT USAGE ON *.* TO `mecha_migration_test`@`127.0.0.1`;", "GRANT CREATE, ALTER, INDEX, REFERENCES ON `project_management_migration_test`.* TO `mecha_migration_test`@`127.0.0.1`;"] });
  assert.equal(formatting.result.ok, true);
  const globalAuthenticationClause = await verify({ grants: ["GRANT USAGE ON *.* TO 'mecha_migration_test'@'127.0.0.1' IDENTIFIED BY PASSWORD '*ABCDEF0123456789'", good[1]] });
  assert.equal(globalAuthenticationClause.result.ok, true);
  assert.equal((await verify({ grants: ["GRANT USAGE ON *.* TO 'someone_else'@'127.0.0.1' IDENTIFIED BY PASSWORD '*ABCDEF0123456789'", good[1]] })).result.category, 'grants_mismatch');
  assert.equal((await verify({ grants: ["GRANT USAGE ON *.* TO 'mecha_migration_test'@'127.0.0.1' IDENTIFIED VIA mysql_native_password USING '*ABCDEF0123456789'", good[1]] })).result.category, 'grants_mismatch');
  const reordered = await verify({ grants: ["GRANT USAGE ON *.* TO 'mecha_migration_test'@'127.0.0.1'", "GRANT REFERENCES, INDEX, CREATE, ALTER ON 'project_management_migration_test'.* TO 'mecha_migration_test'@'127.0.0.1'"] });
  assert.equal(reordered.result.ok, true);
  for (const grants of [
    [good[0], "GRANT CREATE, INDEX, REFERENCES ON `project_management_migration_test`.* TO 'mecha_migration_test'@'127.0.0.1'"],
    [good[0], "GRANT CREATE, ALTER, INDEX, REFERENCES, SELECT ON `project_management_migration_test`.* TO 'mecha_migration_test'@'127.0.0.1'"],
    [good[0], "GRANT CREATE, ALTER, INDEX, REFERENCES ON `other_database`.* TO 'mecha_migration_test'@'127.0.0.1'"],
    ["GRANT USAGE, SELECT ON *.* TO 'mecha_migration_test'@'127.0.0.1'", good[1]],
    [good[0], good[1] + ' WITH GRANT OPTION'],
    [good[0], 'not a grant statement'],
  ]) assert.equal((await verify({ grants })).result.category, 'grants_mismatch');
  assert.equal((await verify({ account: 'mecha_migration_test@localhost' })).result.category, 'account_identity_mismatch');
  assert.equal((await verify({ db: 'other_database' })).result.category, 'database_mismatch');
  assert.doesNotMatch(JSON.stringify((await verify({ connectionError: true })).result), /private|secret|detail/i);
});
