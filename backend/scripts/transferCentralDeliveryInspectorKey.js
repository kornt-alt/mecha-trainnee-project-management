// Atomically publishes the configured application key to a protected Inspector-only file.
'use strict';
const fs = require('fs'); const path = require('path');
const { loadRuntimeEnvironment } = require('../config/runtimeEnvironment');
const { resolveEncryptionKey } = require('../utils/telegramTokenCrypto');
function fail() { throw new Error('KEY_TRANSFER_FAILED'); }
function transferKey({ destination, loadSource = () => loadRuntimeEnvironment().TELEGRAM_TOKEN_ENCRYPTION_KEY, fileSystem = fs } = {}) {
  let temporary; let createdFinal = false; let source;
  try {
    if (!destination || !path.isAbsolute(destination) || path.dirname(destination) === destination) fail();
    source = loadSource(); resolveEncryptionKey(source);
    const parent = path.dirname(destination); const directory = fileSystem.lstatSync(parent);
    if (!directory.isDirectory() || directory.isSymbolicLink() || directory.uid !== process.getuid?.() || (directory.mode & 0o777) !== 0o700) fail();
    try { fileSystem.lstatSync(destination); fail(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    temporary = path.join(parent, `.inspector-key-${process.pid}-${require('crypto').randomUUID()}.tmp`);
    const fd = fileSystem.openSync(temporary, fileSystem.constants.O_WRONLY | fileSystem.constants.O_CREAT | fileSystem.constants.O_EXCL | (fileSystem.constants.O_NOFOLLOW || 0), 0o600);
    let opened = true;
    try {
      fileSystem.fchmodSync(fd, 0o600);
      fileSystem.writeFileSync(fd, `key=${source}\n`, 'utf8');
      fileSystem.fsyncSync(fd);
      fileSystem.closeSync(fd); opened = false;
    } finally { if (opened) { try { fileSystem.closeSync(fd); } catch {} } }
    const tempStat = fileSystem.lstatSync(temporary);
    if (!tempStat.isFile() || tempStat.isSymbolicLink() || tempStat.uid !== process.getuid?.() || (tempStat.mode & 0o777) !== 0o600) fail();
    const content = fileSystem.readFileSync(temporary, 'utf8');
    if (content !== `key=${source}\n`) fail();
    resolveEncryptionKey(content.slice(4, -1));
    fileSystem.linkSync(temporary, destination);
    createdFinal = true;
    fileSystem.unlinkSync(temporary); temporary = undefined;
    const dirFd = fileSystem.openSync(parent, fileSystem.constants.O_RDONLY);
    try { fileSystem.fsyncSync(dirFd); } finally { fileSystem.closeSync(dirFd); }
    return true;
  } catch {
    if (temporary) { try { fileSystem.unlinkSync(temporary); } catch {} }
    if (createdFinal) { try { fileSystem.unlinkSync(destination); } catch {} }
    throw new Error('KEY_TRANSFER_FAILED');
  } finally { source = undefined; }
}
module.exports = { transferKey };
if (require.main === module) {
  try { transferKey({ destination: process.env.MECHA_INSPECTOR_KEY_FILE }); process.stdout.write('PASS\n'); }
  catch { process.stderr.write('FAIL\n'); process.exitCode = 1; }
}
