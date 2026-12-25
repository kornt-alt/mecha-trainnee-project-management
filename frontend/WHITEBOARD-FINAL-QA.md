# Whiteboard Final QA Report

**Date:** 2026-12-16  
**Overall verdict: PASS WITH GAPS**

The focused connector/shape-library browser suites and targeted Whiteboard unit regressions pass. A broader supplemental browser run had unrelated responsive-layout failures; those were not changed or investigated under this task's narrow test-only scope.

## Changes made

Only `tests/boards-flowchart.spec.js` was modified:

- Quick Connect expected default kind corrected from `arrow` to `elbowArrow`.
- Self-click test now asserts Quick Connect remains armed and completes the existing interaction by clicking the target directly, rather than clicking the active direction a second time and toggling it off.
- Split shape text editing/persistence into its own isolated scenario and replaced fixed waits there with Playwright visibility/text/storage condition waits. The all-shapes scenario continues to verify distinct shape geometry and its move/resize behavior.
- Replaced the former four-arrow-only connector case with real browser creation coverage for every one of the nine variants. For each, the test checks the persisted kind and endpoints, rendered SVG connector, endpoint-to-shape-outline distance before and after moving the source, and updated rendered geometry.

No application source, configuration, backend, mock data, or dependencies were changed.

## Nine connector variants — Chromium browser results

The focused test created each variant through the actual picker and canvas interaction, verified one rendered connector with the expected `data-conn-kind`, verified persisted `fromId`/`toId`/`kind`, sampled the actual SVG endpoint against each rendered shape outline (gap < 1.5 px), moved the source shape, and rechecked that the path changed while both endpoints remained attached (gap < 1.5 px).

| Variant | Result |
|---|---|
| Straight Line (`line`) | **PASS** — creation, SVG rendering, persisted endpoints/kind, endpoint contact, source-move attachment |
| Straight Arrow (`arrow`) | **PASS** — same checks |
| Double Arrow (`doubleArrow`) | **PASS** — same checks |
| Elbow (`elbow`) | **PASS** — same checks |
| Elbow Arrow (`elbowArrow`) | **PASS** — same checks |
| Curved Line (`curved`) | **PASS** — same checks |
| Curved Arrow (`curvedArrow`) | **PASS** — same checks |
| Dashed Arrow (`dashed`) | **PASS** — same checks |
| Dotted Arrow (`dotted`) | **PASS** — same checks |

This verifies each kind's creation/rendering and endpoint attachment under movement. Existing focused tests additionally cover arrowhead/route behavior, Quick Connect override, connector movement/resizing, selection/deletion, and undo/reload scenarios. Duplication of each individual connector kind was not covered by the new all-nine test.

## Quick Connect and shape editing

- Corrected default-kind Quick Connect scenario: passed in the focused run and full focused suite.
- Empty-canvas cancellation, Escape, self-click no-op, then target creation and duplicate prevention: passed. Self-click keeps Quick Connect armed; the test now follows that actual behavior.
- Isolated shape label edit: browser opened the editor, filled and committed the text, verified rendered label and localStorage persistence, and confirmed no separate text object was created. Passed.
- Full all-shapes silhouette/move/resize scenario: passed after decoupling text editing.

## Verification commands and results

1. Targeted changed scenarios:
   ```sh
   npx playwright test tests/boards-flowchart.spec.js --grep 'all nine connector kinds|click arrow then target|empty canvas, Escape|shape label editing' --reporter=line --workers=1
   ```
   **4 passed, 0 failed.** (This targeted run preceded adding the stronger per-variant endpoint-gap assertions.)

2. Final focused browser suites, after all edits:
   ```sh
   npx playwright test tests/boards-flowchart.spec.js tests/boards-shape-library.spec.js --reporter=line --workers=1
   ```
   **45 passed, 0 failed** in Chromium. This final run included the enhanced endpoint-gap and movement checks for all nine variants.

3. Targeted all-nine connector test after adding endpoint sampling:
   ```sh
   npx playwright test tests/boards-flowchart.spec.js --grep 'all nine connector kinds' --reporter=line --workers=1
   ```
   **1 passed, 0 failed.**

4. Relevant component/unit regressions:
   ```sh
   CI=true npx react-scripts test --watchAll=false --runInBand \
     src/components/boards/BoardCanvas.access.test.js \
     src/components/boards/shapeGeometry.test.js \
     src/utils/boardStore.project.test.js
   ```
   **3 suites passed; 93 tests passed; 0 failed.** Includes the pan-cancellation component regression coverage.

5. Supplemental broader browser run:
   ```sh
   npx playwright test tests/boards-module.spec.js tests/boards-tools.spec.js tests/boards-responsive.spec.js --reporter=line --workers=1
   ```
   **67 passed, 6 failed / 73 total.** Captured failures included responsive project-board count text expectations (`2 บอร์ด` expected, `2` received at desktop/tablet/mobile) and a mobile toolbar reachability assertion for “เรียงกริดอัตโนมัติ”. These are outside the Quick Connect/shape/connector changes and were not modified. This broader result prevents an unconditional overall PASS.

6. `git diff --check`: **PASS**, no whitespace errors.

## Remaining limitations

- The 6 supplemental responsive-suite failures remain unresolved and were not root-caused here.
- The all-nine test verifies attachment after moving each source, but does not resize each of the nine pairs individually; other existing tests cover connector attachment during movement/resizing for representative kinds.
- No production build was run because only test code and the required QA report were changed.
- No files outside the authorized Playwright test and this required report were intentionally edited. Existing unrelated worktree changes were preserved; no branch changes or commits were made.

## Final test-organization follow-up (2026-12-16)

The all-shapes geometry test now ends after verifying every distinct SVG silhouette. The `storedData` movement/resize interaction is in a separate test with a single pre-seeded shape; the `loginAs` helper remains provided by the enclosing `test.describe` `beforeEach`. All prior move, resize-width, label/no-input assertions remain present. Persistence polling now uses `expect.poll` instead of fixed delays for the move/resize state. The standalone shape label edit/persistence test remains separate and unchanged. No timeout was increased and no assertion was weakened.

Fresh verification after this test-only organization change:

- `npx playwright test tests/boards-flowchart.spec.js tests/boards-shape-library.spec.js --reporter=line --workers=1` — **46 passed, 0 failed** in Chromium, including the separated resize test, all nine connector variants, Quick Connect and shape library coverage.
- `CI=true npx react-scripts test --watchAll=false --runInBand src/components/boards/BoardCanvas.access.test.js src/components/boards/shapeGeometry.test.js src/utils/boardStore.project.test.js` — **3 suites passed; 93 tests passed, 0 failed**.
- `npx eslint --no-ignore tests/boards-flowchart.spec.js` — **0 errors, 0 warnings**.
- `git diff --check` — **passed**.

This is a scoped focused-suite result, not a fresh full repository/browser-suite run. The historical broader responsive run documented above had six gaps, and the responsive 73-test suite was not rerun in this follow-up. Browser/browser-engine coverage beyond Chromium and connector-kind-specific resize coverage remain limitations. Only test organization/assertions and this report were changed for this follow-up; no application code changed.
