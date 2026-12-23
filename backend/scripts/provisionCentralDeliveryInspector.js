// Creates the approved local Inspector account; run only with separate DBA authorization.
'use strict';
const fs = require('fs'); const path = require('path'); const crypto = require('crypto'); const { spawnSync } = require('child_process');
const TARGET = "'mecha_delivery_inspector'@'127.0.0.1'";
const GRANTS = [
  `GRANT SELECT (singleton_id, connection_status, token_ciphertext, token_iv, token_tag) ON project_management_dev.central_telegram_bot_config TO ${TARGET};`,
  `GRANT SELECT (status, attempt_count, max_attempts, next_retry_at, lease_expires_at, created_at, updated_at) ON project_management_dev.central_telegram_deliveries TO ${TARGET};`,
  `GRANT SELECT (delivery_id, outcome, request_started_at, completed_at, lease_expires_at, claimed_at) ON project_management_dev.central_telegram_delivery_attempts TO ${TARGET};`,
];
function makePassword() { return crypto.randomBytes(48).toString('base64url'); }
function writeCredential(file, password) { const dir = path.dirname(file); if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 }); const dirStat = fs.lstatSync(dir); if (!dirStat.isDirectory() || dirStat.isSymbolicLink() || (dirStat.mode & 0o777) !== 0o700 || dirStat.uid !== process.getuid?.()) throw Object.assign(new Error('CREDENTIAL_DIRECTORY_UNSAFE'), { code: 'CREDENTIAL_DIRECTORY_UNSAFE' }); const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600); try { fs.writeFileSync(fd, `host=127.0.0.1\nport=3306\ndatabase=project_management_dev\nuser=mecha_delivery_inspector\npassword=${password}\n`, { encoding: 'utf8' }); fs.fchmodSync(fd, 0o600); } finally { fs.closeSync(fd); } }
function buildProvisionSql(password) { if (!/^[A-Za-z0-9_-]{64}$/.test(password)) throw new Error('PASSWORD_FORMAT_INVALID'); return `CREATE USER ${TARGET} IDENTIFIED BY '${password}';\n${GRANTS.join('\n')}\n`; }
function provision({ credentialFile, execute = (sql) => spawnSync('sudo', ['mariadb', '--protocol=SOCKET'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'ignore', 'ignore'] }) }) {
  if (fs.existsSync(credentialFile)) throw Object.assign(new Error('CREDENTIAL_FILE_EXISTS'), { code: 'CREDENTIAL_FILE_EXISTS' });
  const password = makePassword(); writeCredential(credentialFile, password);
  try { const result = execute(buildProvisionSql(password)); if (result.status !== 0) throw Object.assign(new Error('PROVISIONING_PARTIAL_OR_FAILED'), { code: 'PROVISIONING_PARTIAL_OR_FAILED' }); }
  catch (error) { throw Object.assign(new Error('PROVISIONING_PARTIAL_OR_FAILED'), { code: error.code || 'PROVISIONING_PARTIAL_OR_FAILED' }); }
  finally { /* Keep credential file for the separately reviewed TCP Inspector. */ }
  return { credentialFile, grantCount: GRANTS.length };
}
module.exports = { GRANTS, makePassword, writeCredential, buildProvisionSql, provision };
