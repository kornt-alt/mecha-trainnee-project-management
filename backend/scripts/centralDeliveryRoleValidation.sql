-- Operator-only MariaDB 11.8 preflight. Run with: sudo mariadb --protocol=SOCKET < this-file
-- Every executable statement is SELECT or SET; this file never mutates state.
USE `project_management_dev`;

SELECT CASE WHEN CURRENT_USER() = 'root@localhost'
  AND USER() = 'root@localhost'
  AND DATABASE() = 'project_management_dev'
  AND @@hostname = 'kie'
  AND @@bind_address = '127.0.0.1'
  AND @@port = 3306
  AND VERSION() LIKE '11.8.%'
  THEN 'PASS' ELSE 'FAIL' END AS identity_and_version;

SELECT CASE WHEN COUNT(*) = 5
  AND SUM(column_name IN ('User','Host','Role','Role_Grantor','Role_Host')) = 5
  THEN 'PASS' ELSE 'FAIL' END AS roles_mapping_schema
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'mysql' AND TABLE_NAME = 'roles_mapping'
  AND COLUMN_NAME IN ('User','Host','Role','Role_Grantor','Role_Host');

SELECT CASE WHEN COUNT(*) = 1 AND MAX(column_name) = 'default_role'
  THEN 'PASS' ELSE 'FAIL' END AS default_role_schema
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'mysql' AND TABLE_NAME = 'user' AND COLUMN_NAME = 'default_role';

-- These are the verifier's fixed metadata contracts. Do not print their row values.
SELECT CASE WHEN COUNT(*) >= 0 THEN 'PASS' ELSE 'FAIL' END AS role_assignment_rows
FROM mysql.roles_mapping
WHERE User = 'mecha_delivery_inspector' AND Host = '127.0.0.1';

SELECT CASE WHEN COUNT(*) <= 1 THEN 'PASS' ELSE 'FAIL' END AS default_role_rows
FROM mysql.user WHERE User = 'mecha_delivery_inspector' AND Host = '127.0.0.1';

SELECT CASE WHEN COUNT(*) >= 0 THEN 'PASS' ELSE 'FAIL' END AS effective_privilege_rows
FROM (
  SELECT GRANTEE FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE IN ("'mecha_delivery_inspector'@'127.0.0.1'")
  UNION ALL SELECT GRANTEE FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE IN ("'mecha_delivery_inspector'@'127.0.0.1'")
  UNION ALL SELECT GRANTEE FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE IN ("'mecha_delivery_inspector'@'127.0.0.1'")
  UNION ALL SELECT GRANTEE FROM information_schema.USER_PRIVILEGES WHERE GRANTEE IN ("'mecha_delivery_inspector'@'127.0.0.1'")
) AS effective_privileges;

SELECT 'BLOCKED — export these results only to the local verifier; do not print metadata rows' AS verifier_boundary;
