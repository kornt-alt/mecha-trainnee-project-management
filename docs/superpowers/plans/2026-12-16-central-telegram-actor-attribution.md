# Central Telegram Actor Attribution Implementation Plan

> **For agentic workers:** Implement this plan task-by-task with test-first changes.

**Goal:** Add immutable authenticated-actor snapshots to all five Central Telegram workflow events and render them safely in Telegram messages.

**Architecture:** Resolve actor user ID, display name, and role from the authoritative `users` row using the actor ID supplied by authenticated backend routes. Store the snapshot in the existing Central Outbox JSON payload within the business transaction; format an escaped `ผู้ดำเนินการ:` line while retaining compatibility with legacy payloads.

**Tech Stack:** Node.js, MariaDB JSON payloads, Telegram HTML message formatter, `node:test`.

**Spec:** `/home/kie/.codex/attachments/75808a6b-578f-4411-badc-f70bcbf3605e/Pasted text.txt`

## Global Constraints

- Preserve all existing modified and untracked files.
- Do not modify schema, migrations, destinations, routes, `.env`, or `frontend/build/`.
- Do not send Telegram messages, commit, or push.
- Derive actor identity from authenticated `req.user`; do not trust request-body identity fields.
- Preserve transactional event insertion and historical payload compatibility.

---

### Task 1: Actor snapshots from workflow producers

**Files:** `backend/services/workflow.js`, `backend/tests/workflowService.test.js`

- [ ] Extend the workflow test harness with authoritative user roles and names.
- [ ] Assert actor snapshots for project creation, assignment, submission, approval, and revision.
- [ ] Include forged body actor fields and assert they do not affect the snapshot.
- [ ] Verify missing display names use the safe fallback and snapshots do not change after later user-row changes.
- [ ] Implement one transaction-local actor snapshot resolver and use it for all five event producers.
- [ ] Run the focused workflow service tests.

### Task 2: Outbox payload and Telegram formatting

**Files:** `backend/services/centralTelegramRoutingService.js`, `backend/services/centralTelegramDeliveryWorker.js`, `backend/tests/centralTelegramRouting.test.js`

- [ ] Add regression tests for actor snapshot allowlisting, escaping, role/identifier formatting, legacy `actorName`, and missing actor fallback.
- [ ] Verify tests fail before implementation.
- [ ] Safely retain validated actor snapshot fields in the JSON payload.
- [ ] Render the Thai actor line with HTML escaping and a safe fallback for historical payloads.
- [ ] Run the focused routing/worker formatter tests.

### Task 3: Verification

**Files:** No additional files beyond Tasks 1–2.

- [ ] Run all five workflow producer tests and the Central routing/worker tests.
- [ ] Run relevant backend regressions and `git diff --check`.
- [ ] Inspect the final diffs and ensure no schema, environment, build, or unrelated files changed.
