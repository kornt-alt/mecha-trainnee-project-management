// Provides explicit, same-user local IPC for sanitized API runtime identity checks.
'use strict';
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { mapRuntimeIdentityConfig, validateRuntimeDatabaseIdentity } = require('./runtimeDatabaseIdentity');
const COMMAND = '{"command":"verifyRuntimeDatabaseIdentity"}\n';
const RESULT_KEYS = ['connectionAvailable', 'databaseMatches', 'principalMatches', 'serverHostMatches', 'bindAddressMatches', 'portMatches', 'configuredTcpMatches', 'connectedUserMatches', 'overallPass'];
const STARTUP_ERROR_CATEGORIES = Object.freeze(['IPC_UID_INVALID', 'IPC_DIRECTORY_INVALID', 'IPC_PATH_EXISTS', 'IPC_LISTEN_FAILED', 'IPC_SOCKET_VALIDATION_FAILED', 'IPC_UNAVAILABLE']);
const ERROR_CODES = ['IPC_UNAVAILABLE', 'IPC_REQUEST_INVALID', 'IPC_TIMEOUT', 'IPC_BUSY', 'IPC_CLOSED', 'IDENTITY_CONFIGURATION_MISMATCH', 'IDENTITY_DIAGNOSTIC_FAILED'];
// 0600 and 0700 checks restrict other UIDs; same-UID processes can still interfere.
// This diagnostic is not a security boundary against a compromised same-UID process.
// Socket pathname cleanup relies on the supported Node.js/libuv server-close contract; no unlink fallback exists.
const MAX_REQUEST = 128; const MAX_RESPONSE = 512; const TIMEOUT = 3000; const MAX_ACTIVE = 2; const DRAIN_TIMEOUT = 3000;
function socketPaths(uid = process.getuid?.()) {
  if (!Number.isInteger(uid) || uid < 0) throw startupError('IPC_UID_INVALID');
  const directory = path.join('/tmp', `mecha-api-${uid}`);
  return { directory, socket: path.join(directory, 'runtime-identity.sock') };
}
function sanitizeResult(value) { if (!value || !RESULT_KEYS.every((key) => typeof value[key] === 'boolean')) return null; return Object.fromEntries(RESULT_KEYS.map((key) => [key, value[key]])); }
function isResult(value) { return Boolean(sanitizeResult(value)); }
function startupError(category) { const error = new Error(STARTUP_ERROR_CATEGORIES.includes(category) ? category : 'IPC_UNAVAILABLE'); error.code = error.message; return error; }
function classifyStartupError(error) { return STARTUP_ERROR_CATEGORIES.includes(error?.code) ? error.code : 'IPC_UNAVAILABLE'; }
function fail(error = 'IDENTITY_DIAGNOSTIC_FAILED') { return { error }; }
async function prepareDirectory(directory, uid) {
  const parent = await fs.promises.lstat('/tmp');
  if (!parent.isDirectory() || parent.isSymbolicLink() || parent.uid !== 0 || (parent.mode & 0o1000) === 0) throw startupError('IPC_DIRECTORY_INVALID');
  if (directory !== path.join('/tmp', `mecha-api-${uid}`)) throw startupError('IPC_DIRECTORY_INVALID');
  try { await fs.promises.mkdir(directory, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw startupError('IPC_DIRECTORY_INVALID'); }
  const stat = await fs.promises.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== uid || (stat.mode & 0o777) !== 0o700) throw startupError('IPC_DIRECTORY_INVALID');
}
function createRuntimeIdentityIpc({ pool, env, directory, uid = process.getuid?.() } = {}) {
  if (!pool || typeof pool.getConnection !== 'function') throw startupError('IPC_UNAVAILABLE');
  const config = mapRuntimeIdentityConfig(env);
  const paths = directory ? { directory, socket: path.join(directory, 'runtime-identity.sock') } : socketPaths(uid);
  let server; let ownedSocket; let closing; let shuttingDown = false; const clients = new Set(); const active = new Set();
  function send(client, payload) { if (!client.destroyed) client.end(JSON.stringify(payload) + '\n'); }
  function startTask(client) {
    const request = { client, done: false };
    active.add(request);
    const operation = Promise.resolve().then(() => validateRuntimeDatabaseIdentity({ pool, config }));
    operation.catch(() => {});
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ timeout: true }), TIMEOUT); timer.unref(); });
    Promise.race([operation.then((result) => ({ result })), timeout]).then((outcome) => {
      if (request.done) return;
      request.done = true;
      if (outcome.timeout) { send(client, fail('IPC_TIMEOUT')); client.destroy(); return; }
      send(client, sanitizeResult(outcome.result) || fail());
    }, () => { if (!request.done) { request.done = true; send(client, fail('IDENTITY_DIAGNOSTIC_FAILED')); } })
      .finally(() => { clearTimeout(timer); active.delete(request); });
  }
  async function start() {
    await prepareDirectory(paths.directory, uid);
    try { await fs.promises.lstat(paths.socket); throw startupError('IPC_PATH_EXISTS'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    server = net.createServer((client) => {
      clients.add(client); let data = ''; let handled = false;
      client.setTimeout(TIMEOUT, () => client.destroy());
      client.on('data', (chunk) => {
        if (handled || shuttingDown) return; data += chunk.toString('utf8');
        if (Buffer.byteLength(data) > MAX_REQUEST) { handled = true; send(client, fail('IPC_REQUEST_INVALID')); return; }
        if (!data.endsWith('\n')) return; handled = true;
        if (data !== COMMAND) { send(client, fail('IPC_REQUEST_INVALID')); return; }
        if (active.size >= MAX_ACTIVE) { send(client, fail('IPC_BUSY')); return; }
        startTask(client);
      });
      client.on('error', () => {}); client.on('close', () => clients.delete(client));
    });
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(paths.socket, resolve); });
    } catch { await close(); throw startupError('IPC_LISTEN_FAILED'); }
    try {
      const created = await fs.promises.lstat(paths.socket);
      if (!created.isSocket() || created.isSymbolicLink() || created.uid !== uid) throw startupError('IPC_SOCKET_VALIDATION_FAILED');
      ownedSocket = { dev: created.dev, ino: created.ino };
      await fs.promises.chmod(paths.socket, 0o600);
      const stat = await fs.promises.lstat(paths.socket);
      if (!stat.isSocket() || stat.isSymbolicLink() || stat.uid !== uid || (stat.mode & 0o777) !== 0o600 || stat.dev !== ownedSocket.dev || stat.ino !== ownedSocket.ino) throw startupError('IPC_SOCKET_VALIDATION_FAILED');
      return { close };
    } catch (error) { await close(); throw startupError(classifyStartupError(error) === 'IPC_UNAVAILABLE' ? 'IPC_SOCKET_VALIDATION_FAILED' : classifyStartupError(error)); }
  }
  async function close() {
    if (closing) return closing;
    shuttingDown = true;
    closing = (async () => {
      let serverClosed = Promise.resolve();
      if (server?.listening) serverClosed = new Promise((resolve) => server.close(resolve));
      for (const client of clients) client.destroy();
      // After the drain, unresolved DB work is abandoned-but-still-running. It is not cancelled;
      // the helper retains and later releases its connection, while this IPC instance never replies.
      const drain = new Promise((resolve) => { const timer = setTimeout(resolve, DRAIN_TIMEOUT); timer.unref(); });
      await Promise.race([Promise.all([...active].map((request) => new Promise((resolve) => { const check = () => request.done ? resolve() : setTimeout(check, 10); check(); }))), drain]);
      await serverClosed;
      // Do not unlink by pathname: lstat()+unlink() has a same-UID replacement TOCTOU race.
      // Supported Node.js/libuv close removes the active socket path; if close fails, no replacement is touched.
      void ownedSocket;
    })();
    return closing;
  }
  return { start, close, socketPath: paths.socket };
}
function requestRuntimeIdentity({ uid = process.getuid?.() } = {}) {
  const { socket } = socketPaths(uid);
  return new Promise((resolve) => {
    const client = net.createConnection(socket); let data = ''; let settled = false; let timer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.removeAllListeners('connect');
      client.removeAllListeners('data');
      client.removeAllListeners('error');
      client.removeAllListeners('close');
      client.destroy();
      resolve(result);
    };
    timer = setTimeout(() => finish(fail('IPC_TIMEOUT')), TIMEOUT);
    timer.unref();
    client.on('connect', () => client.write(COMMAND));
    client.on('data', (chunk) => {
      data += chunk.toString('utf8'); if (Buffer.byteLength(data) > MAX_RESPONSE) return finish(fail());
      const end = data.indexOf('\n'); if (end < 0) return; if (end !== data.length - 1) return finish(fail());
      try { const payload = data.slice(0, end); const result = JSON.parse(payload); if ((isResult(result) && JSON.stringify(result) === payload) || (result && Object.keys(result).length === 1 && ERROR_CODES.includes(result.error) && JSON.stringify(result) === payload)) finish(result); else finish(fail()); } catch { finish(fail()); }
    });
    client.on('error', () => finish(fail('IPC_UNAVAILABLE')));
    client.on('close', () => finish(fail('IPC_CLOSED')));
  });
}
module.exports = { COMMAND, RESULT_KEYS, MAX_ACTIVE, STARTUP_ERROR_CATEGORIES, socketPaths, isResult, classifyStartupError, createRuntimeIdentityIpc, requestRuntimeIdentity };
