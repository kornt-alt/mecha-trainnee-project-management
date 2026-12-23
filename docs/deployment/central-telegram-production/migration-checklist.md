# Production Migration Checklist — Approval Required

## Exact Central migration order

The current working-tree `backend/package.json` `db:apply` sequence lists the five files after `schema.sql`; this command remains local-target-only and is not the production path. `backend/db/migrate.js` also declares the dependency chain:

1. `telegram_central_bot.sql` — creates Central Bot configuration storage.
2. `telegram_central_routing.sql` — depends on the bot migration; creates destination, route, delivery, and unrouted-event structures.
3. `telegram_central_delivery_attempts.sql` — depends on routing; adds attempt history and lease/claim constraints.
4. `telegram_central_delivery_outcomes.sql` — depends on attempts; adds the ambiguous delivery status and outcome metadata.
5. `telegram_central_reconciliation.sql` — depends on delivery outcomes; adds reconciliation statuses, keys, and immutable admin decisions.

## Mandatory stop condition

**Do not run `db:apply`, `db:migrate-test`, or hand-written migration SQL on production.** `db:apply` and migration-test settings remain separate from production settings. Use only the dedicated `db:migrate-production` runner after owner/DBA/security approval. Never pass alternate credentials to local runners, reuse the runtime account, or paste SQL manually to bypass guards.

The dedicated runner requires explicit per-invocation `--production`, `--backup-acknowledged`, `--account-design-reviewed`, and `--confirm-migrate` flags, plus `--backup-reference=<approved-reference>` and `--operator=<operator-id>`. The reference and operator ID are attestations; the runner does not verify backup existence, integrity, or restore viability. DBA must verify restorability independently. Its preflight checks all five checksums/contracts and accepts only an applied prefix followed by an unapplied suffix. Unknown, partial, ambiguous, conflicting, or inverted state blocks execution. See the [final release handoff](final-release-handoff.md) for role-specific sequence and acceptance criteria.

## DBA-approved runbook requirements

- Obtain explicit change-window and exact database/schema approval.
- Take a full consistent backup and verify restore viability before DDL; record backup ID and owner without putting credentials in the ticket.
- Run read-only identity and schema preflight on one connection; confirm the expected production identity/database and classify every migration as applied, unapplied, ambiguous, or invalid. Stop for any partial/unknown result.
- Inspect existing tables, columns, indexes, constraints, collations, and migration-contract checksums before applying anything. Never infer applied state from logs alone.
- Apply only the missing migrations in the declared order using the dedicated production runner only. No reset, drop, replacement, seed, or replay of base schema.
- Stop without retry after an ambiguous result. Preserve logs/checkpoints and ask the DBA to reconcile.
- Run read-only post-migration schema-contract verification for all five files. Do not enable worker/routes if any contract is not exactly `applied`.
- Record result and approved recovery/rollback decision.

There are no down migrations documented here. Schema rollback is not authorized; see [rollback guide](rollback-guide.md).
