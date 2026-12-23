// Verifies safe local migration credential rotation without database access.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const helper = require('../scripts/rotateMigrationCredential');

const originalConfig = [
  'DB_MIGRATION_HOST=127.0.0.1',
  'DB_MIGRATION_PORT=3306',
  'DB_MIGRATION_NAME=project_management_dev',
  'DB_MIGRATION_USER=mecha_dev_migrator',
  'DB_MIGRATION_PASSWORD=old-value',
  'OTHER_SETTING=preserve-this',
  '',
].join('\n');

function statLike({ mode = 0o100600, uid = process.getuid(), dev = 1, ino = 2, nlink = 1, symlink = false } = {}) {
  return { mode, uid, dev, ino, nlink, isSymbolicLink: () => symlink, isFile: () => !symlink, isDirectory: () => !symlink };
}

function dependencies(overrides = {}) {
  const log = { databaseSql: [], dbaOptions: null, verifyOptions: null, ended: 0, tempContents: null, published: false };
  return {
    log,
    geteuid: () => 0,
    invokingIdentity: { uid: process.getuid(), username: 'test-user' },
    lstat: (target) => target === helper.CONFIG_PATH ? statLike() : statLike({ mode: 0o40700 }),
    readConfig: () => originalConfig,
    randomBytes: (size) => Buffer.alloc(size, 0xab),
    prompt: async () => 'hidden-dba-input',
    createDbaConnection: async (options) => { log.dbaOptions = options; return ({
      query: async (sql) => {
        if (sql.startsWith('SELECT CURRENT_USER()')) return [[{ authenticated_account: 'root@localhost' }]];
        log.databaseSql.push(sql);
        return [[]];
      },
      end: async () => { log.ended += 1; },
    }); },
    createConnection: async (settings) => {
      log.verifyOptions = settings;
      return { query: async () => [[{ authenticated_account: 'mecha_dev_migrator@127.0.0.1', selected_database: 'project_management_dev' }]], end: async () => {} };
    },
    writeTempFile: async (contents) => { log.tempContents = contents; return '/private/.env.migration.tmp'; },
    unlink: async () => { log.unlinked = true; },
    readTempConfig: () => ({ host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_dev_migrator', password: require('dotenv').parse(log.tempContents).DB_MIGRATION_PASSWORD }),
    publishTempFile: async () => { log.published = true; },
    ...overrides,
  };
}

test('rotation is hard-pinned to the exact account and config file', () => {
  assert.equal(helper.CONFIG_PATH, path.resolve(__dirname, '../.env.migration'));
  assert.equal(helper.TARGET.account, 'mecha_dev_migrator');
  assert.equal(helper.TARGET.accountHost, '127.0.0.1');
  assert.throws(() => helper.validateFileTarget(path.join(os.tmpdir(), '.env.migration')), { code: 'CONFIG_TARGET_REJECTED' });
});

test('generated password has 384 bits of random input and fixed hex encoding', () => {
  let requested;
  const password = helper.generatePassword((size) => { requested = size; return Buffer.alloc(size, 0xcd); });
  assert.equal(requested, 48);
  assert.match(password, /^[a-f0-9]{96}$/);
});

test('SQL string literal escaping handles quote, slash, and unusual characters', () => {
  assert.equal(helper.escapeSqlString("a'b\\c\nd\r\u0000\u001a"), "'a''b\\\\c\\nd\\r\\0\\Z'");
});

test('DBA identity requires root socket execution and fails closed otherwise', () => {
  assert.throws(() => helper.assertPrivilegedIdentity(() => 1000), { code: 'ROOT_SOCKET_AUTH_REQUIRED' });
  assert.doesNotThrow(() => helper.assertPrivilegedIdentity(() => 0));
});

test('configuration replacement preserves all unrelated entries and updates only one key', () => {
  const next = helper.replacePasswordConfig(originalConfig, 'c'.repeat(96));
  assert.match(next, /OTHER_SETTING=preserve-this/);
  assert.equal(next.split('DB_MIGRATION_PASSWORD=').length - 1, 1);
  assert.match(next, /DB_MIGRATION_PASSWORD=c{96}/);
});

test('missing and duplicate password keys fail closed', () => {
  assert.throws(() => helper.replacePasswordConfig('DB_MIGRATION_HOST=127.0.0.1\n', 'x'), { code: 'CONFIG_PASSWORD_KEY_MISSING' });
  assert.throws(() => helper.replacePasswordConfig('DB_MIGRATION_PASSWORD=a\nDB_MIGRATION_PASSWORD=b\n', 'x'), { code: 'CONFIG_DUPLICATE_PASSWORD_KEY' });
});

test('config path, ownership, permissions, hardlinks, and symlinks are rejected', () => {
  assert.throws(() => helper.inspectConfigFile(path.join(os.tmpdir(), 'nope')), { code: 'CONFIG_TARGET_REJECTED' });
  assert.throws(() => helper.inspectConfigFile(helper.CONFIG_PATH, (target) => target === helper.CONFIG_PATH ? statLike({ uid: process.getuid() + 1 }) : statLike({ mode: 0o40700 })), { code: 'CONFIG_FILE_UNSAFE' });
  assert.throws(() => helper.inspectConfigFile(helper.CONFIG_PATH, (target) => target === helper.CONFIG_PATH ? statLike({ mode: 0o100644 }) : statLike({ mode: 0o40700 })), { code: 'CONFIG_FILE_UNSAFE' });
  assert.throws(() => helper.inspectConfigFile(helper.CONFIG_PATH, (target) => target === helper.CONFIG_PATH ? statLike({ symlink: true }) : statLike({ mode: 0o40700 })), { code: 'CONFIG_FILE_UNSAFE' });
  assert.throws(() => helper.inspectConfigFile(helper.CONFIG_PATH, (target) => target === helper.CONFIG_PATH ? statLike({ nlink: 2 }) : statLike({ mode: 0o40700 })), { code: 'CONFIG_FILE_UNSAFE' });
});

test('temp file creation requests exclusive mode 0600 and atomically publishes', async () => {
  let openedPath;
  let openMode;
  const handle = { writeFile: async (contents, options) => { assert.match(contents, /synthetic/); assert.equal(options.mode, 0o600); }, chown: async () => {}, chmod: async (mode) => assert.equal(mode, 0o600), sync: async () => {}, close: async () => {} };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mecha-rotate-test-'));
  const tempPath = await helper.writeTempFile('synthetic', {
    randomBytes: () => Buffer.from('fixed'),
    open: async (filePath, flags, mode) => { openedPath = filePath; openMode = [flags, mode]; return handle; },
  });
  assert.equal(tempPath, openedPath);
  assert.deepEqual(openMode, ['wx', 0o600]);
  let renamed;
  await helper.publishTempFile('/private/temp', statLike(), {
    lstat: () => statLike(), rename: async (from, to) => { renamed = [from, to]; },
  });
  assert.deepEqual(renamed, ['/private/temp', helper.CONFIG_PATH]);
  fs.rmdirSync(dir);
});

test('root invocation requires valid consistent sudo identity and uses the invoking UID', () => {
  assert.deepEqual(helper.invokingIdentity({ SUDO_UID: '1200', SUDO_USER: 'kie' }, () => 0, 'kie:x:1200:1200::/home/kie:/bin/bash\n'), { uid: 1200, username: 'kie' });
  for (const env of [{}, { SUDO_UID: 'abc', SUDO_USER: 'kie' }, { SUDO_UID: '0', SUDO_USER: 'root' }, { SUDO_UID: '1200', SUDO_USER: '../other' }]) {
    assert.throws(() => helper.invokingIdentity(env, () => 0, 'kie:x:1200:1200::/home/kie:/bin/bash\n'), { code: 'SUDO_IDENTITY_INVALID' });
  }
  assert.throws(() => helper.invokingIdentity({ SUDO_UID: '1201', SUDO_USER: 'kie' }, () => 0, 'kie:x:1200:1200::/home/kie:/bin/bash\n'), { code: 'SUDO_IDENTITY_INVALID' });
});

test('ALTER query failure is ambiguous and preserves recovery material without retry', async () => {
  let alterCalls = 0;
  const deps = dependencies({ createDbaConnection: async (options) => {
    deps.log.dbaOptions = options;
    return { query: async (sql) => {
      if (sql.startsWith('SELECT CURRENT_USER()')) return [[{ authenticated_account: 'root@localhost' }]];
      alterCalls += 1;
      throw new Error('timeout after possible transmission');
    }, end: async () => {} };
  } });
  const result = await helper.run({ mode: 'rotate', confirmed: true, ...deps });
  assert.equal(result.state, 'alter_outcome_ambiguous');
  assert.equal(result.recoveryPath, '.env.migration.tmp');
  assert.equal(deps.log.unlinked, undefined);
  assert.equal(alterCalls, 1);
  assert.match(deps.log.tempContents, /DB_MIGRATION_PASSWORD=/);
});

test('dry run validates config without prompting or connecting', async () => {
  const deps = dependencies();
  const result = await helper.run({ mode: 'dry-run', ...deps });
  assert.deepEqual(result, { ok: true, state: 'dry_run_validated' });
  assert.equal(deps.log.databaseSql.length, 0);
});

test('failed DBA identity aborts before ALTER and temp-file creation', async () => {
  const deps = dependencies({
    createDbaConnection: async () => ({ query: async () => [[{ authenticated_account: 'not-root@localhost' }]], end: async () => {} }),
  });
  const result = await helper.run({ mode: 'rotate', confirmed: true, ...deps });
  assert.equal(result.state, 'rotation_not_completed');
  assert.equal(deps.log.tempContents, null);
});

test('partial publish failure retains recovery path without exposing generated password', async () => {
  const deps = dependencies({ publishTempFile: async () => { throw new Error('private detail'); } });
  const result = await helper.run({ mode: 'rotate', confirmed: true, ...deps });
  assert.equal(result.state, 'database_rotated_config_not_published');
  assert.equal(result.recoveryPath, '.env.migration.tmp');
  assert.equal(JSON.stringify(result).includes('ab'.repeat(48)), false);
  assert.equal(deps.log.databaseSql.length, 1);
});

test('verification fails closed and does not expose connection errors', async () => {
  const result = await helper.verifyRotatedAccount('synthetic', {
    createConnection: async () => { throw new Error('private connection details'); },
  });
  assert.equal(result, false);
});

test('rotation query names only the approved account and output has no password', async () => {
  const deps = dependencies();
  const result = await helper.run({ mode: 'rotate', confirmed: true, ...deps });
  assert.equal(result.state, 'rotation_and_sync_verified');
  assert.match(deps.log.databaseSql[0], /^ALTER USER 'mecha_dev_migrator'@'127\.0\.0\.1' IDENTIFIED BY '[a-f0-9]{96}'$/);
  assert.equal(deps.log.databaseSql[0].includes('?'), false);
  assert.deepEqual(deps.log.dbaOptions, { socketPath: '/run/mysqld/mysqld.sock', user: 'root', database: 'project_management_dev', multipleStatements: false });
  assert.equal(Object.hasOwn(deps.log.dbaOptions, 'password'), false);
  assert.equal(deps.log.verifyOptions.user, 'mecha_dev_migrator');
  assert.equal(JSON.stringify(result).includes(deps.log.verifyOptions.password), false);
});
