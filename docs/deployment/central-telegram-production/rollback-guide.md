# Rollback and Recovery Guide

## Safety principles

- Protect the existing MECHA database and website data. Never use reset, drop, truncate, seed, or a destructive replacement procedure.
- No down migrations are provided or authorized. Do not reverse DDL by guessing SQL.
- A full database restore can discard writes made after the backup. Restore only under explicit incident approval after the DBA assesses data-loss/reconciliation requirements.
- Stop on an ambiguous migration or delivery outcome; do not retry automatically.

## Application rollback

1. Obtain incident/change authority approval. Record current release and relevant sanitized error categories.
2. Disable Central event routes through the approved admin procedure, if API is healthy. If not, use the service owner's approved worker stop path; do not kill an unknown process.
3. Roll back only the application release/configuration through the existing process manager to the last known compatible release. Keep the production DB and existing website files/data intact.
4. Keep the Central worker stopped until compatibility is proven. Do not enable employee polling/legacy delivery as a fallback.
5. Re-check API identity, schema compatibility, and health before restoring service. Do not roll application code behind a schema it cannot safely tolerate without maintainer review.

## Database incident recovery

- For partial/ambiguous DDL, stop API/worker rollout changes and have the DBA inspect exact schema state read-only against the approved target.
- Preserve backup identifiers, migration-runner checkpoints, and sanitized logs. Do not rerun migrations or apply hand-written reverse SQL.
- If restore is considered, require explicit DBA/data-owner approval, a validated restore plan, a documented point-in-time and expected data loss, and a separate verification of the restored existing MECHA data. The developer cannot authorize or perform this.
- Reconciliation of ambiguous Telegram sends is an application-admin action and may carry duplicate-message risk. Confirm delivery externally before any manual retry; require the application's explicit duplicate-risk confirmation.

## Exit criteria

Resume only after the DBA confirms all five migration contracts, the app owner confirms release/schema compatibility, identity checks pass, and the incident/change authority approves. No live rollback has been performed as part of this handoff.
