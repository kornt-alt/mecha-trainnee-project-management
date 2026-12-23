// Runs the Central Delivery role verifier through a local DBA Unix socket only.
'use strict';
const { TARGET, ROLE_METADATA_QUERIES, verifyRoleSnapshot } = require('./centralDeliveryRoleVerifier');
const DBA = Object.freeze({ user: 'root', database: 'project_management_dev', socketPath: '/run/mysqld/mysqld.sock', hostname: 'kie', bindAddress: '127.0.0.1', currentUser: 'root@localhost', connectedUser: 'root@localhost' });
const IDENTITY_QUERY = 'SELECT CURRENT_USER() AS currentUser, USER() AS connectedUser, DATABASE() AS databaseName, @@hostname AS hostname, @@bind_address AS bindAddress, @@port AS port, VERSION() AS version';
const GRANT_QUERIES = Object.freeze({
  columns: "SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, COLUMN_NAME AS columnName, IS_GRANTABLE AS isGrantable FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE = ?",
  tables: "SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, NULL AS columnName, IS_GRANTABLE AS isGrantable FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE = ?",
  schemas: "SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, TABLE_SCHEMA AS tableSchema, NULL AS tableName, NULL AS columnName, IS_GRANTABLE AS isGrantable FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE = ?",
  globals: "SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, NULL AS tableSchema, NULL AS tableName, NULL AS columnName, IS_GRANTABLE AS isGrantable FROM information_schema.USER_PRIVILEGES WHERE GRANTEE = ?",
});
function fail(code) { const error = new Error(code); error.code = code; return error; }
function assertIdentity(row) { if (!row || row.currentUser !== DBA.currentUser || row.connectedUser !== DBA.connectedUser || row.databaseName !== DBA.database || row.hostname !== DBA.hostname || row.bindAddress !== DBA.bindAddress || Number(row.port) !== 3306 || typeof row.version !== 'string' || !/^11\.8\./.test(row.version)) throw fail('DBA_IDENTITY_MISMATCH'); }
async function run({ createConnection, config = DBA } = {}) {
  if (typeof createConnection !== 'function' || config.socketPath !== DBA.socketPath || config.database !== DBA.database || config.user !== DBA.user || config.host || config.port !== undefined) throw fail('DBA_TRANSPORT_REJECTED');
  let connection;
  try {
    connection = await createConnection({ socketPath: config.socketPath, user: config.user, database: config.database, multipleStatements: false });
    const [identityRows] = await connection.query(IDENTITY_QUERY); assertIdentity(identityRows?.[0]);
    const [assignmentRows] = await connection.query(ROLE_METADATA_QUERIES.assignments);
    const [defaultRows] = await connection.query(ROLE_METADATA_QUERIES.defaults, ['mecha_delivery_inspector', '127.0.0.1']);
    const grantees = new Set([TARGET, ...assignmentRows.map((row) => `'${row.roleName}'@'${row.roleHostName}'`)]);
    const grants = [];
    for (const grantee of grantees) for (const sql of Object.values(GRANT_QUERIES)) { const [rows] = await connection.query(sql, [grantee]); grants.push(...rows); }
    const result = verifyRoleSnapshot({ assignments: assignmentRows, defaultRoles: defaultRows.map((row) => row.defaultRole).filter(Boolean), grants });
    return { status: 'PASS', directRoleCount: result.directRoleCount, effectiveRoleCount: result.effectiveRoleCount, inheritedPrivilegeCount: result.inheritedPrivilegeCount };
  } catch (error) { throw fail(['DBA_IDENTITY_MISMATCH', 'DBA_TRANSPORT_REJECTED', 'ROLE_METADATA_INVALID', 'ROLE_CYCLE', 'UNEXPECTED_ROLE_ASSIGNMENT', 'UNEXPECTED_ROLE_PRIVILEGE'].includes(error.code) ? error.code : 'ROLE_VERIFICATION_FAILED'); }
  finally { if (connection) await connection.end().catch(() => undefined); }
}
if (require.main === module) { const mysql = require('mysql2/promise'); run({ createConnection: (config) => mysql.createConnection(config) }).then((result) => process.stdout.write(`${JSON.stringify(result)}\n`)).catch((error) => { process.stderr.write(`${error.code || 'ROLE_VERIFICATION_FAILED'}\n`); process.exitCode = 1; }); }
module.exports = { DBA, IDENTITY_QUERY, GRANT_QUERIES, run };
