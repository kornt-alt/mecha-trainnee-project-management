// Loads dedicated Inspector credentials and encryption key without application .env fallback.
'use strict';
const fs = require('fs'); const path = require('path');
const EXPECTED = { host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_delivery_inspector' };
function fail(code) { const error = new Error(code); error.code = code; return error; }
function readSecure(filePath, expectedMode) {
  if (!filePath || !path.isAbsolute(filePath) || filePath.includes('\0')) throw fail('INSPECTOR_PATH_INVALID');
  const dirStat = fs.lstatSync(path.dirname(filePath), { throwIfNoEntry: false }); const stat = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (!dirStat?.isDirectory() || dirStat.isSymbolicLink() || (dirStat.mode & 0o777) !== 0o700 || dirStat.uid !== process.getuid?.()) throw fail('INSPECTOR_DIRECTORY_UNSAFE');
  if (!stat?.isFile() || stat.isSymbolicLink() || (stat.mode & 0o777) !== expectedMode || stat.uid !== process.getuid?.()) throw fail('INSPECTOR_FILE_UNSAFE');
  return fs.readFileSync(filePath, 'utf8');
}
function parsePairs(content, allowed) { const values = Object.create(null); for (const line of content.split(/\r?\n/)) { if (!line) continue; const match = /^([a-z_]+)=(.*)$/.exec(line); if (!match || !allowed.includes(match[1]) || values[match[1]] !== undefined) throw fail('INSPECTOR_FORMAT_INVALID'); values[match[1]] = match[2]; } return values; }
function loadInspectorConfig(filePath = process.env.MECHA_INSPECTOR_CREDENTIAL_FILE) { const values = parsePairs(readSecure(filePath, 0o600), ['host','port','database','user','password']); if (values.host !== EXPECTED.host || values.port !== '3306' || values.database !== EXPECTED.database || values.user !== EXPECTED.user || !values.password) throw fail('INSPECTOR_FORMAT_INVALID'); return { ...EXPECTED, password: values.password }; }
function loadInspectorKey(filePath = process.env.MECHA_INSPECTOR_KEY_FILE) { const values = parsePairs(readSecure(filePath, 0o600), ['key']); if (!values.key) throw fail('INSPECTOR_KEY_INVALID'); return values.key; }
module.exports = { EXPECTED, loadInspectorConfig, loadInspectorKey };
