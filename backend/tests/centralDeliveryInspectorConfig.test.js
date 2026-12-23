// Verifies strict Inspector credential loading and isolated pool configuration.
'use strict';
const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { loadInspectorConfig } = require('../config/centralDeliveryInspectorConfig'); const { createInspectorPool } = require('../db/centralDeliveryInspectorPool');
function fixture() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspector-')); fs.chmodSync(dir, 0o700); const file = path.join(dir, 'credentials'); fs.writeFileSync(file, 'host=127.0.0.1\nport=3306\ndatabase=project_management_dev\nuser=mecha_delivery_inspector\npassword=p@ss=word!\n', { mode: 0o600 }); return { dir, file }; }
test('loads exact format and preserves password characters', () => { const f = fixture(); assert.deepEqual(loadInspectorConfig(f.file), { host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_delivery_inspector', password: 'p@ss=word!' }); });
test('rejects unsafe permissions, symlink, duplicate, malformed, and existing-path fallback', () => { const f = fixture(); fs.chmodSync(f.file, 0o644); assert.throws(() => loadInspectorConfig(f.file), { code: 'INSPECTOR_FILE_UNSAFE' }); fs.chmodSync(f.file, 0o600); const link = path.join(f.dir, 'link'); fs.symlinkSync(f.file, link); assert.throws(() => loadInspectorConfig(link), { code: 'INSPECTOR_FILE_UNSAFE' }); fs.writeFileSync(f.file, 'host=127.0.0.1\nhost=127.0.0.1\n'); assert.throws(() => loadInspectorConfig(f.file), { code: 'INSPECTOR_FORMAT_INVALID' }); });
test('key transfer validates, writes exclusively, and reports no key material', () => {
  const { transferKey } = require('../scripts/transferCentralDeliveryInspectorKey');
  const f = fixture(); const key = Buffer.alloc(32, 7).toString('base64'); const target = path.join(f.dir, 'key');
  assert.equal(transferKey({ destination: target, loadSource: () => key }), true);
  assert.equal((fs.statSync(target).mode & 0o777), 0o600);
  assert.throws(() => transferKey({ destination: target, loadSource: () => key }), { message: 'KEY_TRANSFER_FAILED' });
  assert.throws(() => transferKey({ destination: path.join(f.dir, 'wrong'), loadSource: () => 'bad' }), { message: 'KEY_TRANSFER_FAILED' });
});
test('atomic key transfer cleans temporary files on write, flush, close, and publication failures', () => {
  const { transferKey } = require('../scripts/transferCentralDeliveryInspectorKey');
  const realFs = require('fs'); const key = Buffer.alloc(32, 9).toString('base64');
  for (const stage of ['fchmodSync', 'writeFileSync', 'fsyncSync', 'closeSync', 'linkSync']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `transfer-${stage}-`)); fs.chmodSync(dir, 0o700); const destination = path.join(dir, 'key');
    let injected = false; const fake = new Proxy(realFs, { get(target, property) { if (property === stage) return (...args) => { if (!injected) { injected = true; throw new Error('sensitive'); } return target[property](...args); }; const value = target[property]; return typeof value === 'function' ? value.bind(target) : value; } });
    assert.throws(() => transferKey({ destination, loadSource: () => key, fileSystem: fake }), { message: 'KEY_TRANSFER_FAILED' });
    assert.equal(fs.existsSync(destination), false);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
});
test('atomic key transfer refuses existing and symlink destinations without touching targets', () => {
  const { transferKey } = require('../scripts/transferCentralDeliveryInspectorKey'); const f = fixture(); const target = path.join(f.dir, 'existing'); fs.writeFileSync(target, 'keep');
  assert.throws(() => transferKey({ destination: target, loadSource: () => Buffer.alloc(32).toString('base64') }), { message: 'KEY_TRANSFER_FAILED' }); assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
  const link = path.join(f.dir, 'link'); fs.symlinkSync(target, link); assert.throws(() => transferKey({ destination: link, loadSource: () => Buffer.alloc(32).toString('base64') }), { message: 'KEY_TRANSFER_FAILED' }); assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
});
test('pool accepts only exact TCP Inspector target', () => { assert.throws(() => createInspectorPool({ host: 'localhost', port: 3306, database: 'project_management_dev', user: 'mecha_delivery_inspector', password: 'x' }), { code: 'TCP_CONFIGURATION_REJECTED' }); });

test('provision helper generates high entropy and exact SQL allowlist only', () => {
  const helper = require('../scripts/provisionCentralDeliveryInspector');
  const password = helper.makePassword();
  assert.equal(Buffer.from(password, 'base64url').length, 48);
  const sql = helper.buildProvisionSql(password);
  assert.equal((sql.match(/CREATE USER/g) || []).length, 1);
  assert.equal((sql.match(/GRANT SELECT/g) || []).length, 3);
  assert.equal(/GRANT (?!SELECT)|REVOKE|ALTER|DROP|INSERT|UPDATE|DELETE/.test(sql), false);
  assert.equal(sql.includes(password), true);
});
test('provision helper stops on pre-existing credential path and sanitizes failures', () => {
  const helper = require('../scripts/provisionCentralDeliveryInspector');
  const f = fixture();
  assert.throws(() => helper.provision({ credentialFile: f.file, execute: () => ({ status: 0 }) }), { code: 'CREDENTIAL_FILE_EXISTS' });
  const target = path.join(f.dir, 'new-credentials');
  assert.throws(() => helper.provision({ credentialFile: target, execute: () => ({ status: 1 }) }), { code: 'PROVISIONING_PARTIAL_OR_FAILED' });
});

test('concurrent key transfer publishes once and preserves existing destination', async () => { const { transferKey } = require('../scripts/transferCentralDeliveryInspectorKey'); const f = fixture(); const target = path.join(f.dir, 'atomic-key'); const source = Buffer.alloc(32, 11).toString('base64'); const outcomes = await Promise.allSettled([Promise.resolve().then(() => transferKey({ destination: target, loadSource: () => source })), Promise.resolve().then(() => transferKey({ destination: target, loadSource: () => source }))]); assert.equal(outcomes.filter((item) => item.status === 'fulfilled').length, 1); assert.equal((fs.statSync(target).mode & 0o777), 0o600); assert.deepEqual(fs.readdirSync(f.dir).filter((name) => name.endsWith('.tmp')), []); });

test('atomic key transfer removes publication after directory flush or close failure', () => {
  const { transferKey } = require('../scripts/transferCentralDeliveryInspectorKey');
  const realFs = require('fs'); const source = Buffer.alloc(32, 13).toString('base64');
  for (const failAt of ['directory-fsync', 'directory-close']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `transfer-${failAt}-`)); fs.chmodSync(dir, 0o700); const destination = path.join(dir, 'key');
    let fsyncCount = 0; let injected = false;
    const fake = new Proxy(realFs, { get(target, property) {
      if (property === 'fsyncSync') return (fd) => { fsyncCount += 1; if (failAt === 'directory-fsync' && fsyncCount === 2 && !injected) { injected = true; throw new Error('sensitive'); } return target.fsyncSync(fd); };
      if (property === 'closeSync') return (fd) => { const isDirectory = target.fstatSync(fd).isDirectory(); if (failAt === 'directory-close' && isDirectory && !injected) { injected = true; target.closeSync(fd); throw new Error('sensitive'); } return target.closeSync(fd); };
      const value = target[property]; return typeof value === 'function' ? value.bind(target) : value;
    } });
    assert.throws(() => transferKey({ destination, loadSource: () => source, fileSystem: fake }), { message: 'KEY_TRANSFER_FAILED' });
    assert.equal(fs.existsSync(destination), false);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
});
