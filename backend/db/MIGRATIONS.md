# Database migrations

Migrations live in `db/migrations/` and each file contains exactly one `CREATE TABLE` or `ALTER TABLE` statement. `db/migrate.js` is never loaded by application startup.

## Controlled deployment

Run from the backend directory on the LAN server, after a backup and a maintenance-window preflight:

```bash
node db/migrate.js up --database <database-name> --allow-live
```

The runner requires an explicit database name and refuses the configured database unless `--allow-live` is supplied. It takes the `mecha_schema_migrations` advisory lock, verifies immutable checksums, and stops on `reconcile_required` or checksum mismatch.

Do not retry after a crash or lost connection until the target schema is inspected. After an operator confirms the exact expected schema, reconcile explicitly:

```bash
node db/migrate.js reconcile --database <database-name> --allow-live --version <version> --operator <name> --reason "<reason>"
```

Reconciliation independently verifies the complete migration contract (table, column, and ordered index metadata) before changing ledger state. The command does not drop, recreate, or modify business data. DDL is not treated as transactionally rollbackable on MariaDB 10.3; recovery is inspection, reconciliation, a compensating migration, or restore.

The database port remains server-side only; client browsers use the centralized backend API.
