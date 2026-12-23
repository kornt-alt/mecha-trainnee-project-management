// Tests the private runtime identity IPC with mocked database connections only.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mapRuntimeIdentityConfig, IDENTITY_QUERY } = require('../services/runtimeDatabaseIdentity');
const { COMMAND, createRuntimeIdentityIpc, requestRuntimeIdentity } = require('../services/runtimeDatabaseIdentityIpc');
const fs = require('node:fs/promises');
test.afterEach(async () => { await fs.unlink(require('../services/runtimeDatabaseIdentityIpc').socketPaths().socket).catch(() => {}); });

const env = { DB_HOST: '127.0.0.1', DB_PORT: 3306, DB_NAME: 'project_management_dev', DB_USER: 'mecha_dev_app' };
const row = { currentUser: 'mecha_dev_app@127.0.0.1', connectedUser: 'mecha_dev_app@127.0.0.1', databaseName: 'project_management_dev', hostname: 'kie', bindAddress: '127.0.0.1', port: 3306 };
function mockPool() {
  let releaseCount = 0;
  return { get releaseCount() { return releaseCount; }, async getConnection() { return { async query(sql) { assert.equal(sql, IDENTITY_QUERY); return [[row]]; }, release() { releaseCount += 1; } }; } };
}

test('maps application configuration without exposing values', () => {
  assert.deepEqual(mapRuntimeIdentityConfig(env), { host: env.DB_HOST, port: env.DB_PORT, database: env.DB_NAME, user: env.DB_USER });
  assert.throws(() => mapRuntimeIdentityConfig(null), { code: 'IDENTITY_DIAGNOSTIC_CONFIGURATION_INVALID' });
});

test('uses the exact supplied pool and returns only sanitized IPC fields', async () => {
  const pool = mockPool();
  const ipc = createRuntimeIdentityIpc({ pool, env });
  await ipc.start();
  try {
    const result = await requestRuntimeIdentity();
    assert.deepEqual(Object.keys(result).sort(), ['bindAddressMatches', 'configuredTcpMatches', 'connectedUserMatches', 'connectionAvailable', 'databaseMatches', 'overallPass', 'portMatches', 'principalMatches', 'serverHostMatches'].sort());
    assert.equal(result.configuredTcpMatches, true);
    assert.equal(result.connectedUserMatches, true);
    assert.equal(result.overallPass, true);
    assert.equal(pool.releaseCount, 1);
  } finally { await ipc.close(); }
  assert.equal(require('node:fs').existsSync(ipc.socketPath), false);
});

test('rejects unknown protocol commands without touching the pool', async () => {
  const pool = mockPool();
  const ipc = createRuntimeIdentityIpc({ pool, env });
  await ipc.start();
  try {
    const net = require('node:net');
    const result = await new Promise((resolve) => {
      const client = net.createConnection(ipc.socketPath, () => client.write('{"command":"sql"}\n'));
      let data = ''; client.on('data', (chunk) => { data += chunk; }); client.on('close', () => resolve(JSON.parse(data))); client.on('error', () => resolve({ error: 'transport' }));
    });
    assert.deepEqual(result, { error: 'IPC_REQUEST_INVALID' });
    assert.equal(pool.releaseCount, 0);
  } finally { await ipc.close(); }
});

test('client sends only the fixed command', () => assert.equal(COMMAND, '{"command":"verifyRuntimeDatabaseIdentity"}\n'));

test('bounds a hanging diagnostic response and never emits a late success', async () => {
  const pool = { async getConnection() { return new Promise(() => {}); } };
  const ipc = createRuntimeIdentityIpc({ pool, env });
  await ipc.start();
  try {
    const result = await requestRuntimeIdentity();
    assert.deepEqual(result, { error: 'IPC_TIMEOUT' });
  } finally { await ipc.close(); }
});

test('accepts two active diagnostics and rejects the third without consuming a slot', async () => {
  const pending = [];
  const pool = { getConnection() { return new Promise((resolve) => pending.push(resolve)); } };
  const ipc = createRuntimeIdentityIpc({ pool, env });
  await ipc.start();
  try {
    const first = requestRuntimeIdentity(); const second = requestRuntimeIdentity(); const third = requestRuntimeIdentity();
    for (let attempt = 0; pending.length < 2 && attempt < 20; attempt += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pending.length, 2);
    assert.deepEqual(await third, { error: 'IPC_BUSY' });
    for (const resolve of pending) resolve({ query: async () => [[row]], release() {} });
    assert.equal((await Promise.all([first, second])).every((result) => result.overallPass), true);
  } finally { await ipc.close(); }
});

test('failed requests release their own slots and do not affect a later request', async () => {
  let calls = 0;
  const pool = { async getConnection() { calls += 1; if (calls === 1) throw new Error('mock failure'); return { query: async () => [[row]], release() {} }; } };
  const ipc = createRuntimeIdentityIpc({ pool, env });
  await ipc.start();
  try {
    const failed = await requestRuntimeIdentity();
    assert.deepEqual(failed, { error: 'IDENTITY_DIAGNOSTIC_FAILED' });
    const succeeded = await requestRuntimeIdentity();
    assert.equal(succeeded.overallPass, true);
  } finally { await ipc.close(); }
});


test('client settles with a fixed close error when the server closes first', async () => {
  const ipc = createRuntimeIdentityIpc({ pool: { getConnection: async () => new Promise(() => {}) }, env });
  await ipc.start();
  const request = requestRuntimeIdentity();
  await new Promise((resolve) => setImmediate(resolve));
  await ipc.close();
  assert.ok(['IPC_CLOSED', 'IPC_UNAVAILABLE'].includes((await request).error));
});

test('client close settlement is idempotent after connection failure', async () => {
  const result = await requestRuntimeIdentity({ uid: process.getuid() + 99999 });
  assert.ok(['IPC_UNAVAILABLE', 'IPC_CLOSED'].includes(result.error));
});

test('late database rejection after the IPC timeout is handled without an unhandled rejection', async () => {
  let rejectQuery;
  const pool = { getConnection: async () => ({ query: async () => new Promise((_, reject) => { rejectQuery = reject; }), release() {} }) };
  const ipc = createRuntimeIdentityIpc({ pool, env });
  await ipc.start();
  const request = requestRuntimeIdentity();
  for (let attempt = 0; typeof rejectQuery !== 'function' && attempt < 20; attempt += 1) await new Promise((resolve) => setImmediate(resolve));
  const result = await request;
  assert.deepEqual(result, { error: 'IPC_TIMEOUT' });
  rejectQuery(new Error('late mock failure'));
  await ipc.close();
});

test('repeated shutdown does not close or destroy the shared pool', async () => {
  let ended = false;
  const pool = { ...mockPool(), end: async () => { ended = true; }, destroy: () => { ended = true; } };
  const ipc = createRuntimeIdentityIpc({ pool, env });
  await ipc.start();
  await Promise.all([ipc.close(), ipc.close(), ipc.close()]);
  assert.equal(ended, false);
});



test('regular file at the socket path is preserved and startup fails closed', async () => {
  await fs.writeFile(require('../services/runtimeDatabaseIdentityIpc').socketPaths().socket, 'operator-owned');
  const ipc = createRuntimeIdentityIpc({ pool: mockPool(), env });
  await assert.rejects(ipc.start(), { message: 'IPC_PATH_EXISTS' });
  assert.equal(await fs.readFile(ipc.socketPath, 'utf8'), 'operator-owned');
});

test('active listener ownership prevents a second startup and preserves the path', async () => {
  const first = createRuntimeIdentityIpc({ pool: mockPool(), env });
  await first.start();
  const second = createRuntimeIdentityIpc({ pool: mockPool(), env });
  await assert.rejects(second.start(), { message: 'IPC_PATH_EXISTS' });
  await first.close();
});

test('normal shutdown removes the active socket and permits a second startup', async () => {
  const first = createRuntimeIdentityIpc({ pool: mockPool(), env });
  await first.start();
  await first.close();
  assert.equal(await fs.stat(first.socketPath).catch(() => null), null);
  const second = createRuntimeIdentityIpc({ pool: mockPool(), env });
  await second.start();
  await second.close();
});


test('returns connected-user failure without exposing the raw USER value', async () => {
  const pool = { async getConnection() { return { query: async () => [[{ ...row, connectedUser: 'unexpected-user' }]], release() {} }; } };
  const ipc = createRuntimeIdentityIpc({ pool, env });
  await ipc.start();
  try {
    const result = await requestRuntimeIdentity();
    assert.equal(result.connectedUserMatches, false);
    assert.equal(result.configuredTcpMatches, true);
    assert.equal(result.overallPass, false);
    assert.equal(JSON.stringify(result).includes('unexpected-user'), false);
  } finally { await ipc.close(); }
});

test('rejects malformed helper results instead of serializing apparent success', async () => {
  const pool = { async getConnection() { return { query: async () => [[{ ...row, connectedUser: undefined }]], release() {} }; } };
  const ipc = createRuntimeIdentityIpc({ pool, env });
  await ipc.start();
  try {
    const result = await requestRuntimeIdentity();
    assert.equal(result.connectedUserMatches, false);
    assert.equal(result.overallPass, false);
  } finally { await ipc.close(); }
});
