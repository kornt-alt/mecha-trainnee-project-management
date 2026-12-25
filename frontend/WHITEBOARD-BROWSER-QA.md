# Whiteboard Browser QA Report

**Run date:** 2026-12-16 09:08 (Asia/Bangkok)  
**Overall verdict: PASS WITH GAPS**

## Scope and execution

Used the already-running frontend at `http://127.0.0.1:3000` (HTTP HEAD returned 200; existing `react-scripts start` process was observed and left running). Ran Playwright Chromium against that application; no app source or feature code was changed. Command:

```sh
PATH=/home/win/.nvm/versions/node/v26.13.0/bin:$PATH npx playwright test tests/boards-shape-library.spec.js tests/boards-flowchart.spec.js --reporter=line
```

Result: **41 passed, 3 failed / 44 total**. Failures are recorded below. The test run generated Playwright failure artifacts under `test-results/`; this report is the only intentional file written. No Git operations that alter state were performed.

## Nine connector variants

The rendered-browser suite has a real-canvas test titled “each connector kind creates an attached connector with the right geometry”. It arms the Arrow tool four times and creates four arrow connectors. It does **not** individually create all nine variants. A separate picker test checks that nine controls render and each test id exists. Another test checks visually distinct icon SVGs. Thus these results must not be misrepresented as individual end-to-end verification.

| Variant | Browser result in this run |
|---|---|
| Straight Line (`line`) | Picker control exists in browser; individual canvas creation not verified |
| Straight Arrow (`arrow`) | Canvas creation/rendering verified as one of four arrows; endpoint specifics not separately verified for this variant |
| Double Arrow (`doubleArrow`) | Picker control exists; individual canvas creation not verified |
| Elbow (`elbow`) | Picker control exists; dedicated picker-over-Quick-Connect/reload case was among the completed test sequence; overall run passed that case |
| Elbow Arrow (`elbowArrow`) | Picker control exists; dedicated geometry/reload test was among the completed sequence; overall run passed that case |
| Curved Line (`curved`) | Picker control exists; individual canvas creation not verified |
| Curved Arrow (`curvedArrow`) | Picker control exists; individual canvas creation not verified |
| Dashed Arrow (`dashed`) | Picker control exists; individual canvas creation not verified |
| Dotted Arrow (`dotted`) | Picker control exists; individual canvas creation not verified |

The suite reached all connector tests, and its connector-specific tests passed except the Quick Connect cases below. The test output confirms the picker options, icon distinguishability, generic arrow creation, connector attachments/geometry, and dedicated elbow/elbow-arrow scenarios. It does not establish that each of the nine kinds was individually drawn and verified.

## Browser-verified findings

- **Connector library/UI:** shape-library suite completed, including categories, nine controls, visually distinguishable connector icons, collapse/expand, scrolling, and active state. These test cases passed.
- **Canvas connector rendering:** generic arrow creation test created four SVG connector objects in `#connectorsLayer`; assertions checked an arrow marker. Passed.
- **Attachment/geometry:** tests for connector-to-shape silhouette endpoints and updates after moving/resizing were exercised; suite output continued past those tests without reporting failures. Passed.
- **Elbow behavior:** the dedicated picker override cases and elbow-arrow-to-diamond route/reload test completed without reported failure. Passed.
- **Quick Connect:** directional controls test passed; Ctrl+Z/removal and move-survival scenario passed. Two Quick Connect cases failed (details below), so behavior is not fully reliable.
- **Selection/deletion:** connector stays attached after moving/resizing and can be selected/deleted test passed. Connector selection and deletion were observed through DOM assertions.
- **Undo/Redo:** general shape create/undo, connector create/undo, repeated undo/redo, and undo-button equivalence tests ran and passed. The quick-connect-specific Ctrl+Z scenario passed.
- **Persistence:** dedicated elbow-arrow route survived reload; elbow/elbow-arrow override cases checked persisted geometry after reload and passed.
- **Toolbar/UI:** picker UI assertions passed. Broader responsive layout, pan-cancellation state restoration, and all toolbar appearance were not comprehensively checked in this run.

## Failures

1. **Quick Connect kind expectation failed** — `tests/boards-flowchart.spec.js:657`, “click arrow then target creates an attached connector; the target is not moved or edited”. Stored connector kind was `elbowArrow`, while test expected `arrow`. This is a real browser-run assertion failure; this test setup may retain an armed connector kind from another interaction, but the cause was not diagnosed in this read-only QA.
2. **Quick Connect target creation failed** — `tests/boards-flowchart.spec.js:720`, “empty canvas, Escape and a self-click cancel cleanly; duplicates are prevented”. After the test’s interaction, storage contained zero connectors where it expected one. Browser test failed; root cause undetermined.
3. **Unrelated shape editing timeout** — `tests/boards-flowchart.spec.js:371`, every-shape render/edit scenario timed out waiting 300 ms after a double-click (overall test timeout reached at `page.waitForTimeout(300)`). This is not a connector-specific failure; root cause undetermined.

## Automated-test evidence vs inspection

The results above are from actual Playwright Chromium runs against the running app, not source-only assertions. Source/spec inspection confirms the test suite defines nine connector IDs, plus dedicated tests for connector geometry, attachment, Quick Connect, deletion, and reload. **Source inspection is not evidence those nine variants were individually browser-tested.** No separate manual-browser session was performed. Pan cancellation was not tested by this run; existing pan-related test names/source do not substitute for that requested browser check.

## Untested / limitations

- Individual end-to-end creation and rendering for all nine connector kinds (only picker presence for all nine; generic arrow creation and selected elbow scenarios).
- Each variant’s arrow direction/style, attachment under movement and resize, selection, duplicate behavior, deletion, undo/redo, and reload persistence individually.
- Pan cancellation restoring transform and persisted viewport, normal pan after cancellation, and cancellation history behavior.
- Full toolbar appearance and responsive inspection beyond the picker assertions.
- The two Quick Connect failures were not diagnosed or rerun.

No changes to application source/features were made. Playwright did write failure artifacts during the run; no pre-existing files were intentionally edited. Existing unrelated working-tree changes were left untouched.
