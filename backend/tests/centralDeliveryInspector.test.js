// Verifies the Central Telegram readiness inspector without database or network access.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { encryptCentralTelegramToken } = require('../utils/telegramTokenCrypto');
const { inspect, QUERIES, ACCOUNT, IDENTITY, validateTcpConfig } = require('../scripts/centralDeliveryInspector');
const key = crypto.randomBytes(32).toString('base64');
const columns = [['central_telegram_bot_config', 'singleton_id', 'connection_status', 'token_ciphertext', 'token_iv', 'token_tag'], ['central_telegram_deliveries', 'status', 'attempt_count', 'max_attempts', 'next_retry_at', 'lease_expires_at', 'created_at', 'updated_at'], ['central_telegram_delivery_attempts', 'delivery_id', 'outcome', 'request_started_at', 'completed_at', 'lease_expires_at', 'claimed_at']].flatMap(([tableName, ...names]) => names.map((columnName) => ({ grantee: ACCOUNT, tableSchema: 'project_management_dev', tableName, columnName, privilegeType: 'SELECT', isGrantable: 'NO' })));
const validGrants = [
  { grants: 'GRANT USAGE ON *.* TO `mecha_delivery_inspector`@`127.0.0.1`' },
  { grants: 'GRANT SELECT (`singleton_id`, `connection_status`, `token_ciphertext`, `token_iv`, `token_tag`) ON `project_management_dev`.`central_telegram_bot_config` TO `mecha_delivery_inspector`@`127.0.0.1`' },
  { grants: 'GRANT SELECT (`status`, `attempt_count`, `max_attempts`, `next_retry_at`, `lease_expires_at`, `created_at`, `updated_at`) ON `project_management_dev`.`central_telegram_deliveries` TO `mecha_delivery_inspector`@`127.0.0.1`' },
  { grants: 'GRANT SELECT (`delivery_id`, `outcome`, `request_started_at`, `completed_at`, `lease_expires_at`, `claimed_at`) ON `project_management_dev`.`central_telegram_delivery_attempts` TO `mecha_delivery_inspector`@`127.0.0.1`' },
];
function mockQuery({ identity = IDENTITY, columns: granted = columns, tables = [], schemas = [], globals = [{ grantee: ACCOUNT, privilegeType: 'USAGE', isGrantable: 'NO' }], grants = validGrants, bot = [], failSql = null } = {}) {
  const encrypted = encryptCentralTelegramToken('not-returned', key);
  const map = new Map([[QUERIES.identity, [identity]], [QUERIES.columns, [granted]], [QUERIES.tables, [tables]], [QUERIES.schemas, [schemas]], [QUERIES.globals, [globals]], [QUERIES.grants, [grants]], [QUERIES.bot, [bot.length ? [{ singleton_id: 1, connection_status: 'connected', token_ciphertext: encrypted.ciphertext, token_iv: encrypted.iv, token_tag: encrypted.tag }] : []]], [QUERIES.deliveryCounts, [[]]], [QUERIES.attemptCounts, [[]]], [QUERIES.totalAttempts, [[{ count: 0 }]]], [QUERIES.expiredAttempts, [[{ count: 0 }]]]]);
  return async (sql) => { if (sql === failSql) throw new Error('ciphertext secret-value'); assert.ok(map.has(sql)); return map.get(sql); };
}
const base = { connection: { host: '127.0.0.1', port: 3306 }, roleVerification: { assertCurrent: async () => ({ verified: true }) } };
test('rejects every identity mismatch and non-TCP configuration', async () => {
  for (const field of Object.keys(IDENTITY)) await assert.rejects(inspect({ ...base, query: mockQuery({ identity: { ...IDENTITY, [field]: 'wrong' } }), encryptionKey: key }), { code: 'IDENTITY_MISMATCH' });
  for (const connection of [{ host: 'localhost', port: 3306 }, { host: '127.0.0.1', port: 3307 }, { host: '127.0.0.1', port: 3306, socketPath: '/tmp/mysql.sock' }]) assert.throws(() => validateTcpConfig(connection), { code: 'TCP_CONFIGURATION_REJECTED' });
});
test('rejects wrong grantee, duplicate, missing, extra, scoped and global privileges', async () => {
  const cases = [
    [{ columns: columns.map((row, i) => i ? row : { ...row, grantee: "'other'@'127.0.0.1'" }) }, 'UNEXPECTED_COLUMN_PRIVILEGE'],
    [{ columns: [...columns, columns[0]] }, 'UNEXPECTED_COLUMN_PRIVILEGE'],
    [{ columns: columns.slice(1) }, 'UNEXPECTED_COLUMN_PRIVILEGE'],
    [{ columns: [...columns, { ...columns[0], columnName: 'extra' }] }, 'UNEXPECTED_COLUMN_PRIVILEGE'],
    [{ schemas: [{ grantee: ACCOUNT, privilegeType: 'SELECT', isGrantable: 'NO' }] }, 'UNEXPECTED_SCOPED_PRIVILEGE'],
    [{ globals: [{ grantee: ACCOUNT, privilegeType: 'SELECT', isGrantable: 'NO' }] }, 'UNEXPECTED_GLOBAL_PRIVILEGE'],
    [{ grants: validGrants.map((row, i) => i ? row : { grants: 'GRANT inactive_role TO `mecha_delivery_inspector`@`127.0.0.1`' }) }, 'UNEXPECTED_ROLE_ASSIGNMENT'],
    [{ grants: validGrants.map((row, i) => i ? row : { grants: 'GRANT default_role TO `mecha_delivery_inspector`@`127.0.0.1`' }) }, 'UNEXPECTED_ROLE_ASSIGNMENT'],
    [{ grants: validGrants.map((row, i) => i ? row : { grants: 'GRANT nested_role TO `mecha_delivery_inspector`@`127.0.0.1`' }) }, 'UNEXPECTED_ROLE_ASSIGNMENT'],
    [{ grants: [] }, 'ROLE_GRANT_OUTPUT_INVALID'],
    [{ grants: [{ Grants: 'not a grant' }] }, 'ROLE_GRANT_OUTPUT_INVALID'],
    [{ grants: [{ grants: 'GRANT USAGE ON *.* TO account' }, { grants: 'GRANT USAGE ON *.* TO account' }] }, 'ROLE_GRANT_OUTPUT_INVALID'],
    [{ grants: validGrants.map((row, i) => i ? row : { grants: 'GRANT ALL PRIVILEGES ON *.* TO `mecha_delivery_inspector`@`127.0.0.1`' }) }, 'UNEXPECTED_DIRECT_PRIVILEGE'],
    [{ grants: validGrants.map((row, i) => i ? row : { grants: 'GRANT SELECT (`singleton_id`, `connection_status`, `token_ciphertext`, `token_iv`, `wrong`) ON `project_management_dev`.`central_telegram_bot_config` TO `mecha_delivery_inspector`@`127.0.0.1`' }) }, 'UNEXPECTED_DIRECT_PRIVILEGE'],
    [{ grants: validGrants.map((row, i) => i ? row : { grants: 'GRANT USAGE ON *.* TO `mecha_delivery_inspector`@`127.0.0.1` WITH GRANT OPTION' }) }, 'UNEXPECTED_DIRECT_PRIVILEGE'],
    [{ grants: [...validGrants].reverse() }, null],
  ];
  for (const [options, code] of cases) {
    if (code) await assert.rejects(inspect({ ...base, query: mockQuery(options), encryptionKey: key }), { code });
    else await inspect({ ...base, query: mockQuery(options), encryptionKey: key });
  }
});
test('returns only sanitized booleans and aggregate counts', async () => {
  const result = await inspect({ ...base, query: mockQuery({ bot: [1] }), encryptionKey: key });
  assert.equal(result.centralBot.ready, true);
  assert.equal(JSON.stringify(result).includes('not-returned'), false);
  assert.equal(JSON.stringify(result).includes('ciphertext'), false);
});
test('fails closed on malformed token fields and redacts database errors', async () => {
  const query = mockQuery({ bot: [1], failSql: QUERIES.bot });
  await assert.rejects(inspect({ ...base, query, encryptionKey: key }), { code: 'INSPECTION_FAILED' });
  const malformed = mockQuery({ bot: [1] });
  const result = await inspect({ ...base, query: async (sql, values) => { const response = await malformed(sql, values); if (sql === QUERIES.bot) response[0][0].token_tag = 'bad'; return response; }, encryptionKey: key });
  assert.equal(result.centralBot.tokenDecryptionValid, false);
});
test('redacts coded driver failures and rejects unknown SQL', async () => {
  const query = mockQuery();
  await assert.rejects(inspect({ ...base, query: async (sql, values) => { if (sql === QUERIES.identity) { const error = new Error('secret-value'); error.code = 'ER_ACCESS_DENIED_ERROR'; throw error; } return query(sql, values); }, encryptionKey: key }), { code: 'INSPECTION_FAILED' });
  await assert.rejects(inspect({ ...base, query: async (sql, values) => { if (sql === QUERIES.identity) return query('SELECT unexpected', values); return query(sql, values); }, encryptionKey: key }), { code: 'INSPECTION_FAILED' });
});
test('emits only read-only SQL and exact account parameters', async () => {
  const seen = []; const query = mockQuery();
  await inspect({ ...base, query: async (sql, values) => { seen.push({ sql, values }); return query(sql, values); }, encryptionKey: key });
  assert.equal(seen.every(({ sql }) => Object.values(QUERIES).includes(sql)), true);
  assert.equal(new Set(seen.map(({ sql }) => sql)).size, Object.keys(QUERIES).length);
  assert.equal(seen.filter(({ values }) => values?.[0] === ACCOUNT).length, 4); assert.equal(seen.filter(({ sql }) => sql === QUERIES.grants).length, 1);
});
