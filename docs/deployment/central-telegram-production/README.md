# MECHA Central Telegram Production Handoff

This package is for the administrator of the existing MECHA production server. It is a planning and approval checklist, not authorization to deploy, connect to production, run migrations, or send Telegram messages. No production hostnames or secret values belong in this document.

## Current decision

**HOLD — not deployable yet.** Production migration now has a separate, explicit runner (`npm run db:migrate-production`) and resolver. It requires the dedicated reviewed migration account, TLS, same-connection identity, clean five-contract preflight, backup-reference and operator attestations, account-design review, and migration confirmation. The ordinary npm command contains no approval flags. Backup attestations do not verify restore viability. `npm run db:apply` remains local-only and must not be used against production. Source preparation is not authorization to run the new command.

## Existing deployment shape

The repository describes Apache serving the existing `frontend/build/` and proxying `/PROJECT-MANAGEMENT/api/` to the Node/Express API (`backend/index.js`, normally port 3011). Keep that existing site/data intact. API and workers are separate processes: `npm start` starts the API; `npm run worker:central-delivery` runs `backend/worker.js --central-only`. Do not use `npm run worker` for this rollout.

The API includes Central Bot and Central routing administration routes. The dedicated Central worker sends outbox deliveries. The runtime database identity gate is required before the API listens and before the worker becomes operational; each runtime pool checkout is also identity checked. The exact production DB connection values and live identity have not been verified.

## Required approvals and prerequisites

1. Server administrator confirms release location, Node version, process manager, service account, Apache proxy path, maintenance window, and existing rollback method.
2. DBA approves the exact production DB/schema target, TLS hostname/CA, runtime account `mecha_runtime_app`, and its least-privilege grants. No production credentials are supplied by the developer.
3. DBA reviews the dedicated `db:migrate-production` runner, its separate migration account, target identity, TLS, and per-run confirmation requirements. `db:apply` remains local-only and is not a production command; do not work around its target guard.
4. Administrator verifies a tested, restorable pre-change backup and retention/restore ownership.
5. Security owner approves Central Bot token custody, encryption-key custody, Telegram group/topic membership, event privacy, and test-message content.
6. Operations approves monitoring, single-worker policy, ambiguity/reconciliation ownership, and rollback authority.

## Files

See [final release handoff](final-release-handoff.md), [deployment manifest](deployment-manifest.md), [environment template](environment-template.example), [migration checklist](migration-checklist.md), [administrator checklist](administrator-checklist.md), and [rollback guide](rollback-guide.md).

## No live verification performed

This handoff was prepared from source and documentation only. No server, database, environment file, credential, Telegram API, worker, API process, or production service was accessed. Follow the administrator checklist only after approvals; stop on any mismatch or unknown state.
