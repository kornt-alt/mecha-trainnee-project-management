# Central Telegram Event Catalog and Topic Routing Implementation Plan

> **For agentic workers:** Execute inline task-by-task; use test-driven development and verify each task before proceeding.

**Goal:** Connect verified real project/task workflow actions to Central Telegram Topic routes and clearly describe routable event categories in Thai.

**Architecture:** Extend the existing `central_telegram` event catalog and outbox service. Enqueue new events through the transaction connection used by workflow business operations, retain the current route and immutable destination/Bot snapshot model, and render concise escaped Telegram HTML in the existing Central Delivery Worker.

**Tech Stack:** Node.js, Express service layer, MariaDB transactions, Node test runner, React-Bootstrap Admin routing page, React Scripts/Jest.

**Spec:** User-provided “MECHA — Complete Central Telegram Event Catalog & Topic-Based Notification Routing”.

## Global Constraints

- Work only in `/home/kie/Desktop/Project/project_management`, branch `telegram`; preserve every existing modified and untracked file.
- Never reset, clean, restore, stash, switch branches, commit, or push.
- Never modify `frontend/build/`, `.env`, or production/shared/central databases.
- Use only local `project_management_dev` at `127.0.0.1`; verify server identity before any DB query.
- Do not rerun migrations, modify schema, start workers, or send real Telegram messages.
- Preserve employee-owned Bot, Central Bot, outbox, worker isolation, retries, idempotency, and existing route data.

---

### Task 1: Catalog metadata and route response

**Files:** `backend/services/centralTelegramRoutingService.js`, `backend/tests/centralTelegramRouting.test.js`

- [ ] Test that listRoutes returns all supported route settings with category/description metadata, including the real `PROJECT_CREATED` and existing task events.
- [ ] Run the focused Node test and verify the expected missing metadata failure.
- [ ] Add canonical event metadata for `PROJECT_CREATED`, `TASK_ASSIGNED`, task review events, and mark existing `TASK_REASSIGNED` as currently having no real producer.
- [ ] Preserve existing event codes and route records; add no schema changes.
- [ ] Rerun focused tests.

### Task 2: Transactional workflow producers and accurate payloads

**Files:** `backend/services/workflow.js`, `backend/tests/workflowService.test.js`

- [ ] Test `PROJECT_CREATED` event ID/payload and task assignment event ID/payload from actual workflow operations.
- [ ] Test submission/review actor names and preserve existing employee-owned Telegram events.
- [ ] Test that a Central enqueue failure rejects the business transaction callback so the transaction rolls back.
- [ ] Run focused workflow tests and verify they fail for missing Central enqueue/payload behavior.
- [ ] Add a transaction-local name lookup helper; enqueue `PROJECT_CREATED` and `TASK_ASSIGNED` via `centralEvent(conn, ...)`; use stable IDs based on created DB IDs.
- [ ] Enrich existing task review payloads with database names and actual optional context; do not generate unsupported project status/progress/reassign/delete events.
- [ ] Rerun focused workflow tests.

### Task 3: Thai categorized Admin route descriptions and safe message details

**Files:** `backend/services/centralTelegramDeliveryWorker.js`, `backend/tests/centralTelegramRouting.test.js`, `frontend/src/components/admin/CentralTelegramRoutingPanel.js`, `frontend/src/components/admin/CentralTelegramRoutingPanel.test.js`

- [ ] Test escaped Telegram content for new project/assignment fields and optional due-date omission.
- [ ] Test that route UI renders localized category and event descriptions from the API contract without changing saved routing semantics.
- [ ] Add label/template handling for `PROJECT_CREATED` and assignment recipient/due-date fields using existing HTML escaping and length bounds.
- [ ] Render category, Thai event description, and current producer availability in the existing event routing controls; preserve one-to-many destinations and disabled-route controls.
- [ ] Rerun focused backend/frontend tests.

### Task 4: Full verification and readiness report

**Files:** no additional feature files; inspect full diff.

- [ ] Run targeted backend tests, full backend suite, targeted frontend tests, full frontend suite, and `git diff --check`.
- [ ] Build frontend with `BUILD_PATH=/tmp/mecha-event-routing-build` only.
- [ ] Verify `worker:central-delivery --central-only` regression using tests only; do not start a worker.
- [ ] Report event catalog, producer status, existing destinations/routes/unrouted events from the identity-verified local read-only inspection, test results, and real-message status as not sent.
