# MECHA Central Telegram — Final Release Handoff

## Executive summary

This handoff summarizes the source implementation and reported offline verification for Central Telegram. It is for the project owner, DBA, security owner, and deployment operator. It is not authorization to deploy, connect to a production system, run migrations, start a worker, or send a Telegram message.

**Release status: CONDITIONAL — production deployment and live acceptance remain pending.** The source contains a dedicated production migration path and runtime identity/TLS gates. The available evidence is source-level review and offline tests only. No production migration, production database identity/grant check, production TLS connection, backup restore test, or live Telegram delivery has been verified by this handoff.

## Current release status

- Central Telegram producers, routing/outbox handling, delivery attempts/outcomes, and reconciliation are implemented in source.
- Five additive Central Telegram migrations are defined in dependency order below.
- Production migration configuration is separate from local migration and migration-test configuration. The migration runner requires explicit per-invocation confirmation and an operator/backup attestation; these attestations do not verify backup validity.
- Runtime and schema-migration identities are designed separately: `mecha_runtime_app` for application runtime and `mecha_schema_migrator` for schema work. Production account creation and grants have not been verified.
- Offline test evidence is recorded below as user-provided results; it is not live acceptance evidence.

## Implemented architecture and routing

Business workflow producers enqueue Central events within their transaction path. Central routing resolves configured event routes and destinations into durable delivery work. Telegram delivery is performed by the dedicated Central Delivery Worker, not by the API request path. A separate legacy per-user Telegram flow remains part of the source architecture and must not be enabled inadvertently in this release.

Implemented Central event producers and routing categories:

| Event | Meaning | Source status |
|---|---|---|
| `PROJECT_CREATED` | Project created | Implemented |
| `TASK_ASSIGNED` | Task assigned | Implemented |
| `TASK_SUBMITTED_FOR_REVIEW` | Work submitted for review | Implemented |
| `TASK_APPROVED` | Task approved | Implemented |
| `TASK_REVISION_REQUESTED` | Revision requested | Implemented |
| `TASK_REASSIGNED` | Reassignment | No producer is implemented; routing service rejects enabling unsupported events |

Each supported event must have an explicitly approved destination configuration. Missing/disabled routes do not authorize sending elsewhere. Do not infer production group/topic identifiers from repository contents; the owner and Telegram group administrator must provide and approve exact destinations and privacy expectations.

## Migration inventory and order

The runner requires these five migration files, in this exact order, with source-defined checksums and schema contracts:

1. `telegram_central_bot.sql` — Central bot configuration schema.
2. `telegram_central_routing.sql` — Central destinations, routes, delivery outbox, and unrouted event schema; depends on bot.
3. `telegram_central_delivery_attempts.sql` — Attempt/claim and lease structures; depends on routing.
4. `telegram_central_delivery_outcomes.sql` — Ambiguous outcome support and outcome metadata; depends on attempts.
5. `telegram_central_reconciliation.sql` — Reconciliation status, attempt key, and audit decisions; depends on outcomes.

Before execution the dedicated runner checks file checksums, validates identity on the same connection used for inspection/execution, inspects all five contracts, and accepts only an applied-prefix/unapplied-suffix state. Partial, unknown, ambiguous, conflicting, or inverted states block execution. DDL outcomes can be ambiguous; the runner stops and requires manual inspection rather than automatic retry or destructive rollback.

`db:apply` is **not** a production migration command. The current working-tree package diff expands it to base schema plus the five Central migrations while retaining the local migration configuration. That package change requires explicit project-owner approval and must not be repurposed for production. `db:migrate-test` is the isolated migration-test entry point. `db:migrate-production` invokes the dedicated runner without embedding approval flags.

The command interface accepts explicit per-run `--production`, `--backup-acknowledged`, `--account-design-reviewed`, and `--confirm-migrate` flags plus `--backup-reference=<approved-reference>` and `--operator=<operator-id>`. Do not fill placeholders until approvals exist. The runner validates but does not retain/log these identifiers. The backup reference is a human attestation, not proof of backup existence, integrity, or restore viability.

## Security controls visible in source

- Production schema migration reads only `DB_PRODUCTION_MIGRATION_*` settings; it does not select runtime, development, seed, or migration-test configuration.
- Migration and runtime accounts are separate in configuration (`mecha_schema_migrator` versus `mecha_runtime_app`). DBA-approved least-privilege grants remain to be provisioned and verified.
- Migration runner verifies `CURRENT_USER()` and `DATABASE()` on its actual migration connection before schema inspection or DDL.
- Production migration requires a CA bundle and TLS certificate and hostname verification in the configured MySQL2 connection. Production CA provenance and actual server certificate matching remain unverified.
- API startup is gated on runtime identity validation. The worker runtime validates identity before starting workers; runtime pool checkout identity checks are part of the source path.
- `worker:central-delivery` maps to `worker.js --central-only`; that path forces employee polling and legacy delivery flags off and Central delivery on. Do not use generic `npm run worker` for this rollout.
- Delivery uses durable outbox/attempt state, idempotency constraints, bounded retry behavior, and leases/fencing. Ambiguous outcomes are quarantined for reconciliation and are not automatically resent.
- No automatic destructive database rollback is provided or authorized.

These are source-level observations, not proof that production deployment settings, database grants, or process-manager configuration enforce them.

## Recorded verification evidence

The following results were supplied by the project owner and are recorded, not independently rerun for this document:

- `cd backend && node --test tests/*.test.js` — 459 passed, 0 failed, 0 skipped; reported duration 20,383 ms.
- Production Migration Runner focused tests — 30/30 passed (reported result).
- Relevant JavaScript syntax checks — passed (reported result).
- `git diff --check` — passed (reported result).
- The reported offline suite contacted no production, development, or migration-test database, Telegram API, or external service, and modified no files.

These results do not constitute production acceptance. The independent live database identity/grant/TLS checks, backup restore evidence, and approved Telegram test delivery are still pending.

## Outstanding approvals and prerequisites

Supply actual values only through approved administrator/secret-management channels; never add them to this document or source control:

- Approved production database host/name/port: `[DBA to provide]`
- Expected migration account identity: `[DBA to provide and verify]`
- Expected runtime account identity: `[DBA to provide and verify]`
- Trusted CA deployment path and provenance: `[security/DBA to provide]`
- Backup reference and independent restore-validation record: `[DBA to provide]`
- Release artifact identifier/signature: `[owner to provide]`
- Approved change window: `[owner/operator to provide]`
- Approved Telegram group/topic and test content: `[owner/group administrator to provide]`
- Monitoring/on-call and ambiguity reconciliation owner: `[operations to provide]`

## Production deployment checklist

Do not perform these steps from this handoff without the named approvals. Record evidence in the approved change ticket without secrets.

1. **Release and package approval — Project owner.** Approve the immutable release artifact and review the working-tree package changes: `db:apply` now chains base schema plus five Central migrations; `db:migrate-test` is added; `db:migrate-production` is added. Confirm the artifact’s branch/commit and release integrity out of band. Preserve unrelated worktree changes.
2. **Target approval — DBA and security owner.** Provide and approve the exact production database target, expected server identity, TLS hostname, and schema. Reject any missing or inconsistent value. Do not use a developer/local database target.
3. **Migration identity and grants — DBA/security.** Provision/verify `mecha_schema_migrator` separately from runtime. Grant only what the reviewed migrations require on the approved schema; no global/account-administration privileges. Independently inspect and record grants.
4. **Runtime identity and grants — DBA/security.** Provision/verify `mecha_runtime_app` independently with only reviewed application runtime privileges and no DDL/migration privileges. Confirm identity/database behavior using an approved read-only verification process.
5. **TLS trust — Security/DBA.** Deploy the CA bundle through the approved secure path; verify provenance, permissions, expiry/rotation, and that the configured hostname is covered by the server certificate. Do not disable certificate or hostname verification.
6. **Backup — DBA/backup owner.** Take the approved consistent backup and independently verify restore viability using the organization’s recovery procedure. Record the backup reference and evidence outside this application. Runner acknowledgements do not verify it.
7. **Change window — Project owner/operations.** Approve the exact window, stop conditions, escalation contacts, and operator responsible for the run.
8. **Artifact and migration review — Owner/DBA.** Inspect the exact release artifact and compare all five migration checksums/contracts to the reviewed source. Confirm no local/test config or secret files are included.
9. **Production migration — Authorized operator with DBA oversight.** Only after steps 1–8, invoke the dedicated `db:migrate-production` runner with its explicit per-invocation confirmations and approved backup/operator identifiers. Do not execute `db:apply`, local migration commands, or hand-written SQL on production. Stop on any identity, checksum, contract, dependency, or ambiguous outcome; never auto-retry.
10. **Post-migration verification — DBA.** On an approved read-only connection, verify exact `CURRENT_USER()` and `DATABASE()`, then verify every one of the five contracts is `applied`, with no partial/unexpected objects. Record sanitized evidence.
11. **API deployment — Deployment operator.** Deploy the reviewed release and production configuration using the approved process manager. Start/restart the API only with service-owner authorization. Verify startup identity gate and health; never replace the existing website or application data.
12. **Central worker deployment — Deployment operator/operations.** Start only the `worker:central-delivery` entry point after schema and API checks. Confirm exactly the intended Central worker is ready; confirm employee polling and legacy delivery workers remain disabled. Do not start workers as part of this document task.
13. **Telegram test delivery — Owner, security, group administrator, operator.** Obtain explicit approval for exact group/topic, content, timing, and test account/bot. Perform one controlled test only under that approval. Do not use discovery or test endpoints without approval.
14. **Acceptance and monitoring — Operations/owner.** Verify the delivery outcome and safe logs; confirm monitoring for worker/API availability, queue age, retries, Telegram rate limits, permanent failures, and ambiguous volume. Assign a reconciliation owner before enabling event routes.
15. **Decision — Owner/DBA/operations.** Record acceptance or hold/escalation. Do not enable routes or broaden rollout while any contract, identity, delivery, privacy, or monitoring item remains unresolved.

## Post-deployment acceptance criteria

Acceptance requires all of the following evidence, not just successful process startup:

- Exact production account/database identity verified on the same runtime/migration connections.
- TLS certificate chain and hostname verification observed successful using the trusted deployed CA.
- All five migration contracts verified as applied, with no partial/unknown schema state.
- Runtime grants confirmed least privilege and distinct from migration grants.
- API startup and health checks pass under the approved configuration.
- Only the Central Delivery Worker is enabled; no employee polling or legacy delivery worker is active unintentionally.
- One explicitly approved Telegram test to the approved group/topic succeeds and is reflected in durable delivery state.
- Logs contain no credentials/tokens; monitoring and escalation are operational.
- Backup/restore evidence, change approval, and final decision are recorded by their owners.

## Failure handling and escalation

- Any target identity, TLS, grant, checksum, contract, or dependency mismatch: stop before DDL and escalate to DBA/security.
- Any uncertain DDL result or failed post-apply verification: stop immediately. Do not retry, roll back, drop, or manually repair. Preserve sanitized runner output and ask DBA to inspect the exact schema against contracts.
- API/worker identity failure: do not enable routes or delivery; stop/revert only through the approved service-owner plan.
- Telegram timeout/ambiguous result: do not send again automatically. Keep the event in its ambiguous/reconciliation workflow and escalate to the designated operator.
- Rollback of application code is separate from database rollback. No down migrations are authorized; follow [rollback guide](rollback-guide.md) and obtain DBA/owner approval before any recovery action.

## Explicit non-verification statement

No production migration, production database identity/grant/TLS check, backup restore test, production service operation, or live Telegram delivery has been verified by this handoff. No production migration or live Telegram delivery has yet been verified. Production readiness is not claimed.
