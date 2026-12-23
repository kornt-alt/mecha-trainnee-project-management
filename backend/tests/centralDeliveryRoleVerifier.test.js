// Verifies the isolated effective-role snapshot verifier without database access.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TARGET, verifyRoleSnapshot, createRoleVerificationGuard } = require('../scripts/centralDeliveryRoleVerifier');
const base = { assignments: [], defaultRoles: [], grants: [], expectedNoRoles: true };
const role = (userName, hostName, roleName, roleHostName = '%') => ({ userName, hostName, roleName, roleHostName });
test('accepts a proven account with no roles and returns only sanitized counts', () => { assert.deepEqual(verifyRoleSnapshot(base), { verified: true, directRoleCount: 0, effectiveRoleCount: 0, inheritedPrivilegeCount: 0 }); });
test('rejects direct, default, nested, cycle, malformed, and unexpected role privilege state', () => {
  const cases = [
    { ...base, assignments: [role('mecha_delivery_inspector', '127.0.0.1', 'audit_role')] },
    { ...base, assignments: [role('mecha_delivery_inspector', '127.0.0.1', 'audit_role')], defaultRoles: ["'audit_role'@'%'"] },
    { ...base, assignments: [role('mecha_delivery_inspector', '127.0.0.1', 'audit_role'), role('audit_role', '%', 'audit_role')] },
    { ...base, assignments: [{ userName: 'mecha_delivery_inspector' }] },
    { ...base, expectedNoRoles: false, assignments: [role('mecha_delivery_inspector', '127.0.0.1', 'audit_role')], grants: [{ grantee: "'audit_role'@'%'", isGrantable: 'YES' }] },
  ];
  for (const snapshot of cases) assert.throws(() => verifyRoleSnapshot(snapshot));
  assert.throws(() => verifyRoleSnapshot({ ...base, assignments: [role('mecha_delivery_inspector', '127.0.0.1', 'audit_role'), role('audit_role', '%', 'nested_role')] }), { code: 'UNEXPECTED_ROLE_ASSIGNMENT' });
});
test('rejects missing default-role assignment and unrelated malformed metadata', () => {
  assert.throws(() => verifyRoleSnapshot({ ...base, defaultRoles: ["'missing'@'%'"] }));
  assert.doesNotThrow(() => verifyRoleSnapshot({ ...base, assignments: [role('other', 'localhost', 'audit_role')] }));
});
test('revalidates immediately and rejects stale or changed role state', async () => {
  let clock = 0; let snapshot = base; const guard = createRoleVerificationGuard({ loadSnapshot: async () => snapshot, now: () => clock, maxAgeMs: 10 });
  await guard.verify(); assert.equal((await guard.assertCurrent()).verified, true);
  snapshot = { ...base, assignments: [role('mecha_delivery_inspector', '127.0.0.1', 'audit_role')] }; await assert.rejects(guard.assertCurrent(), (error) => ['ROLE_STATE_CHANGED', 'UNEXPECTED_ROLE_ASSIGNMENT'].includes(error.code));
  snapshot = base; clock = 11; await assert.rejects(guard.assertCurrent(), { code: 'ROLE_VERIFICATION_STALE' });
});
test('does not expose target metadata or raw errors', async () => { const guard = createRoleVerificationGuard({ loadSnapshot: async () => { throw new Error(TARGET); } }); await assert.rejects(guard.verify(), (error) => error.code === 'ROLE_VERIFICATION_FAILED' && !error.message.includes(TARGET)); });
