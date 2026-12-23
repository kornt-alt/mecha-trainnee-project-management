# Deployment Manifest

Ship one reviewed, version-consistent backend release. This list identifies Central Telegram runtime and schema sources; it is not a file-copy instruction to overwrite a live installation. Preserve the existing database and website. Do not include `frontend/build/` in this feature rollout.

## Runtime and configuration files

- `backend/index.js`
- `backend/worker.js`
- `backend/package.json` and the repository's corresponding lockfile, if used by the administrator's deployment process
- `backend/config/databaseTarget.js`
- `backend/config/env.js`
- `backend/config/runtimeEnvironment.js`
- `backend/config/runtimeDatabase.js`
- `backend/config/telegramWorkerDatabaseIsolation.js`
- `backend/db/pool.js`
- `backend/services/identityCheckedDatabasePool.js`
- `backend/services/runtimeDatabaseIdentity.js`
- `backend/services/runtimeApiStartup.js`
- `backend/services/transactionRunner.js`
- `backend/services/telegramWorkerRuntime.js`

## Central Telegram application files

- `backend/routes/telegramCentralBot.js`
- `backend/routes/telegramCentralRouting.js`
- `backend/services/telegramCentralBotService.js`
- `backend/services/centralTelegramRoutingService.js`
- `backend/services/centralTelegramDeliveryWorker.js`
- `backend/services/centralTelegramReconciliationService.js`
- `backend/services/telegramApiClient.js`
- `backend/services/workflow.js` (event producers)
- `backend/utils/telegramTokenCrypto.js`
- Existing auth/error middleware and shared dependencies referenced by those files must remain at the exact matching release version.

## Schema and migration sources

- `backend/db/migrate.js`
- `backend/config/migrationDatabase.js`
- `backend/db/telegram_central_bot.sql`
- `backend/db/telegram_central_routing.sql`
- `backend/db/telegram_central_delivery_attempts.sql`
- `backend/db/telegram_central_delivery_outcomes.sql`
- `backend/db/telegram_central_reconciliation.sql`

The base `backend/db/schema.sql` is pre-existing application schema, not a Central-only migration. Do not replay or replace it on a database containing real data without a separately reviewed plan.

## Not runtime payload

Tests and this documentation are not required for runtime execution, but retain them in the source release and review them. Do not deploy local test-delivery/provisioning scripts as production operational tools unless separately approved. Do not copy any local `.env*`, credential, recovery, or secret files. Generate production configuration independently through the approved secret-management process.

## Release integrity

Administrator must receive an immutable release identifier and independently confirm file hashes/signature from the approved release channel. No release identifier or checksum is asserted by this handoff. The developer does not have production filesystem/SSH access to verify what is installed.
