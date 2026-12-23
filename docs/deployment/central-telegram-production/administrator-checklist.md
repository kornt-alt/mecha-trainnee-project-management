# Administrator Command and Approval Checklist

This is a gated checklist, not an instruction to execute now. Replace no placeholders until the DBA/security owner approves the exact target and change window. Never put a password after `-p`, in a command argument, shell history, or a ticket. Use interactive prompts/secret manager where a tool requires credentials.

## Before the window

- [ ] Approve release identifier and compare it with the independent release manifest.
- [ ] Confirm current API service, worker/service-manager policy, Apache proxy target, and installed Node version. Do not restart anything until approved.
- [ ] Confirm the existing production DB name and server identity through the DBA; do not use developer/local defaults.
- [ ] Provision `mecha_runtime_app` for the exact approved production database only. Grant only the runtime DML/reads needed by application code; no global grants, DDL, account administration, or migration privileges. Review grants separately with DBA.
- [ ] Provision/protect a CA bundle at an absolute path readable by the service account, regular and non-symlink, not group/world-writable, owned by root or the service account. Confirm trusted provenance, expiry, and rotation owner.
- [ ] Inject `DB_RUNTIME_MODE=production`, `DB_PRODUCTION_*`, JWT secret, and `TELEGRAM_TOKEN_ENCRYPTION_KEY` using the approved secret manager. Ensure worker and API receive matching approved DB configuration. Never copy a developer `.env`.
- [ ] Obtain owner/DBA/security approval for the dedicated production migration runner, migration account, and backup evidence. The backup acknowledgement supplied to the runner is an attestation only; the DBA must independently verify restore viability. Until all approvals exist, **stop before all DDL**.

## Offline release preparation on the server

After obtaining release approval, from the administrator-approved release directory:

```sh
cd <approved-release>/backend
npm ci --omit=dev
```

Do not run `db:apply`, `db:migrate-test`, seed, provisioning, or credential-rotation commands during deployment. Verify the package lock matches the approved release before `npm ci`.

## Database checks (only after separate DBA approval)

Use the approved DB CLI/client with TLS CA and server-certificate verification enabled, and an interactive password prompt or managed credential injection. Do not put a password in the command. On the same read-only connection, verify `CURRENT_USER()` and `DATABASE()` match the approved runtime account and database before inspecting schema. Abort on mismatch. No shell command against production is supplied here because the production target/client syntax is not known.

Use only the dedicated `db:migrate-production` runner after the migration checklist's approvals. `db:apply` and `db:migrate-test` are not production commands. Do not improvise an SQL client command for DDL; the runner's `--backup-acknowledged` flag is not proof that a backup is restorable.

## API/worker sequence (requires service-owner approval)

1. Deploy code and environment to the administrator's approved release path; do not replace existing website data or `frontend/build/`.
2. Start/restart the API only through the existing approved process manager after DB backup and schema preflight approvals. Its repository entry point is `npm start` from `backend/`; the API must pass identity validation before listening.
3. Verify the health route using the existing Apache/API route or local loopback from the server. Do not place production hostname values in this document.
4. Confirm no employee polling/legacy delivery workers are enabled in the API environment.
5. Only after post-migration contracts pass and a second operator approves, start one Central worker using:
   `npm run worker:central-delivery`
6. Verify worker startup and logs contain only safe categories, then monitor delivery/reconciliation status before enabling event routes.

## Bot and destinations

- [ ] Admin enters the Central Bot token through the authenticated admin UI/API, never this file or a CLI argument. The app encrypts it with `TELEGRAM_TOKEN_ENCRYPTION_KEY`.
- [ ] Admin confirms bot access to the exact intended group/topic and verifies membership with group owner.
- [ ] Configure only approved destinations and event routes. Confirm event privacy and recipients with data owner.
- [ ] Test-message endpoint is a real Telegram send. Its fixed source-defined content is `MECHA Central Bot connection test`. Get explicit approval for that content and the exact group/topic before invoking `POST /PROJECT-MANAGEMENT/api/telegram/central-destinations/<id>/test-message`. Do not call discovery/test routes without authorization.
- [ ] Activate event routes only after test approval and monitoring are ready.

## Health and monitoring

- Health endpoint documented by the app: `/PROJECT-MANAGEMENT/api/health`. It reports API/database status, not successful Telegram delivery.
- Review Central delivery history, attempts, retry categories, and ambiguous queue through admin-only endpoints/UI. Assign an on-call owner for `ambiguous`; never automatically re-send an ambiguous message.
- Monitor API/worker process health, DB connection failures, TLS/certificate expiry, queue age, retry rates, Telegram 429s, permanent failures, and ambiguous volume. Confirm alert routing before enabling routes.
