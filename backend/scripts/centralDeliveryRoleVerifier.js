// Verifies a separately obtained MariaDB role metadata snapshot without exposing metadata.
'use strict';

const TARGET = "'mecha_delivery_inspector'@'127.0.0.1'";
const ROLE_METADATA_QUERIES = Object.freeze({
  assignments: 'SELECT User AS userName, Host AS hostName, Role AS roleName, Role_Host AS roleHostName FROM mysql.roles_mapping',
  defaults: 'SELECT User AS userName, Host AS hostName, default_role AS defaultRole FROM mysql.user WHERE User = ? AND Host = ?',
  grants: 'SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, COLUMN_NAME AS columnName, IS_GRANTABLE AS isGrantable FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE IN (?) UNION ALL SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, TABLE_SCHEMA AS tableSchema, NULL AS COLUMN_NAME, IS_GRANTABLE AS isGrantable FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE IN (?) UNION ALL SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, TABLE_SCHEMA AS tableSchema, NULL AS COLUMN_NAME, IS_GRANTABLE AS isGrantable FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE IN (?) UNION ALL SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, NULL AS TABLE_SCHEMA, NULL AS COLUMN_NAME, IS_GRANTABLE AS isGrantable FROM information_schema.USER_PRIVILEGES WHERE GRANTEE IN (?)',
});
function fail(code) { const error = new Error(code); error.code = code; return error; }
function account(name, host) { return `'${name}'@'${host}'`; }
function verifyRoleSnapshot(snapshot, expectedAccount = TARGET) {
  try {
    if (!snapshot || !Array.isArray(snapshot.assignments) || !Array.isArray(snapshot.grants) || !Array.isArray(snapshot.defaultRoles)) throw fail('ROLE_METADATA_INVALID');
    const assignments = snapshot.assignments;
    const assignmentKeys = assignments.map((row) => `${row.userName}@${row.hostName}:${row.roleName}@${row.roleHostName}`);
    if (assignmentKeys.some((key) => !key || key.includes('undefined')) || new Set(assignmentKeys).size !== assignmentKeys.length) throw fail('ROLE_METADATA_INVALID');
    const targetRows = assignments.filter((row) => account(row.userName, row.hostName) === expectedAccount);
    const roles = new Map();
    for (const row of assignments) {
      if (!row.userName || !row.hostName || !row.roleName || !row.roleHostName) throw fail('ROLE_METADATA_INVALID');
      const owner = account(row.userName, row.hostName);
      const role = account(row.roleName, row.roleHostName);
      if (!roles.has(owner)) roles.set(owner, new Set());
      roles.get(owner).add(role);
    }
    const defaults = snapshot.defaultRoles;
    if (new Set(defaults).size !== defaults.length || defaults.some((role) => typeof role !== 'string')) throw fail('ROLE_METADATA_INVALID');
    const directRoles = new Set(targetRows.map((row) => account(row.roleName, row.roleHostName)));
    if (defaults.some((role) => !/^'[^']+'@'[^']+'$/.test(role))) throw fail('ROLE_METADATA_INVALID');
    if (defaults.some((role) => !directRoles.has(role))) throw fail('ROLE_METADATA_INVALID');
    const visited = new Set(); const active = new Set(); const effectiveRoles = new Set();
    function visit(role) {
      if (active.has(role)) throw fail('ROLE_CYCLE');
      if (visited.has(role)) return;
      active.add(role); visited.add(role); effectiveRoles.add(role);
      for (const child of roles.get(role) || []) visit(child);
      active.delete(role);
    }
    for (const role of directRoles) visit(role);
    if (directRoles.size || effectiveRoles.size) throw fail('UNEXPECTED_ROLE_ASSIGNMENT');
    const allowedGrantees = new Set([expectedAccount, ...effectiveRoles]);
    for (const grant of snapshot.grants) {
      if (!grant || !allowedGrantees.has(grant.grantee) || grant.isGrantable !== 'NO' || !['SELECT', 'USAGE'].includes(grant.privilegeType)) throw fail('UNEXPECTED_ROLE_PRIVILEGE');
    }
    return Object.freeze({ verified: true, directRoleCount: directRoles.size, effectiveRoleCount: effectiveRoles.size, inheritedPrivilegeCount: snapshot.grants.filter((grant) => effectiveRoles.has(grant.grantee)).length });
  } catch (error) {
    const safe = new Set(['ROLE_METADATA_INVALID', 'ROLE_CYCLE', 'UNEXPECTED_ROLE_ASSIGNMENT', 'UNEXPECTED_ROLE_PRIVILEGE']);
    throw fail(safe.has(error.code) ? error.code : 'ROLE_VERIFICATION_FAILED');
  }
}
function createRoleVerificationGuard({ loadSnapshot, now = Date.now, maxAgeMs = 1000 } = {}) {
  if (typeof loadSnapshot !== 'function' || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) throw fail('ROLE_VERIFIER_CONFIGURATION_INVALID');
  let state;
  return Object.freeze({
    verify: async () => { try { const snapshot = await loadSnapshot(); const result = verifyRoleSnapshot(snapshot); state = { snapshot, result, verifiedAt: now() }; return result; } catch (error) { throw fail(['ROLE_METADATA_INVALID', 'ROLE_CYCLE', 'UNEXPECTED_ROLE_ASSIGNMENT', 'UNEXPECTED_ROLE_PRIVILEGE'].includes(error.code) ? error.code : 'ROLE_VERIFICATION_FAILED'); } },
    assertCurrent: async () => { if (!state || now() - state.verifiedAt > maxAgeMs) throw fail('ROLE_VERIFICATION_STALE'); const snapshot = await loadSnapshot(); const result = verifyRoleSnapshot(snapshot); if (JSON.stringify(snapshot) !== JSON.stringify(state.snapshot)) throw fail('ROLE_STATE_CHANGED'); state = { snapshot, result, verifiedAt: now() }; return result; },
  });
}
module.exports = { TARGET, ROLE_METADATA_QUERIES, verifyRoleSnapshot, createRoleVerificationGuard };
