// backend/tests/userAdminIdentityDiagnose.test.js — Verifies sanitized identity diagnosis.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { userAdminIdentityDiagnose } = require('../scripts/user');
const config = { host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_user_admin', password: 'fixture-secret' };
const good = { currentUser: 'mecha_user_admin@127.0.0.1', connectedUser: 'mecha_user_admin@127.0.0.1', databaseName: 'project_management_dev', hostname: 'kie', bindAddress: '127.0.0.1', port: 3306 };
const run = async (row, extra = {}) => { const output = []; const old = console.log; console.log = (line) => output.push(line); try { return { result: await userAdminIdentityDiagnose({ config, createConnection: async () => ({ query: async () => [[row]], end: async () => {} }), ...extra }), output }; } finally { console.log = old; } };
for (const field of ['databaseMatches', 'principalMatches', 'connectedUserMatches', 'serverHostMatches', 'bindAddressMatches', 'portMatches']) test(`reports ${field} false`, async () => { const row = { ...good }; if (field === 'databaseMatches') row.databaseName = 'wrong'; if (field === 'principalMatches') row.currentUser = 'wrong@127.0.0.1'; if (field === 'connectedUserMatches') row.connectedUser = 'wrong@127.0.0.1'; if (field === 'serverHostMatches') row.hostname = 'wrong'; if (field === 'bindAddressMatches') row.bindAddress = 'wrong'; if (field === 'portMatches') row.port = 3307; const { result } = await run(row); assert.equal(result[field], false); assert.equal(result.overallPass, false); });
test('reports successful identity', async () => { const { result } = await run(good); assert.equal(result.overallPass, true); assert.equal(result.connectionAvailable, true); });
test('fails closed for unavailable and malformed results', async () => { const unavailable = await run(null, { createConnection: async () => { throw new Error('driver secret'); } }); assert.equal(unavailable.result.overallPass, false); const malformed = await run({ connectedUser: 7 }); assert.equal(malformed.result.identityFieldsValid, false); assert.equal(malformed.result.overallPass, false); });
test('output contains only sanitized booleans and no raw values', async () => { const { output } = await run(good); assert.equal(output.length, 1); assert.equal(output[0].includes('mecha_user_admin'), false); assert.equal(output[0].includes('fixture-secret'), false); assert.equal(output[0].includes('kie'), false); });

test('keeps CURRENT_USER host independent from USER host', async () => {
  const { result } = await run({ ...good, connectedUser: 'mecha_user_admin@localhost' });
  assert.equal(result.principalMatches, true);
  assert.equal(result.connectedUserMatches, true);
  assert.equal(result.overallPass, true);
});
test('rejects wrong CURRENT_USER username and host', async () => {
  assert.equal((await run({ ...good, currentUser: 'other@127.0.0.1' })).result.principalMatches, false);
  assert.equal((await run({ ...good, currentUser: 'mecha_user_admin@localhost' })).result.principalMatches, false);
});
