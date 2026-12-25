# Whiteboard Shape Resize Diagnostic

## Verdict
**Test/setup issue confirmed; no application resize defect reproduced.** The original all-shapes test's exact `storedData` resize interaction succeeds when isolated with the same mouse action sequence and authenticated board setup. This does not prove that the original aggregate test cannot hit browser load/timing sensitivity, but the evidence supports accumulated setup/test timing rather than broken resize logic.

## Exact original failure
In `tests/boards-flowchart.spec.js`, `every shape renders its own distinct silhouette and can be edited` (around line 369), the test creates all shapes, drags `storedData`, then reads `.board-resize-handle`'s bounding box, presses down at its center, and calls `page.mouse.move(handle.x + 60, handle.y + 40, { steps: 6 })` (around line 410). The 30-second test timeout fired during that `mouse.move`; Playwright reported `Test timeout of 30000ms exceeded`. Original saved context/screenshot:
- `test-results/boards-flowchart-Flowchart-e1405-ilhouette-and-can-be-edited-chromium/error-context.md`
- `test-results/boards-flowchart-Flowchart-e1405-ilhouette-and-can-be-edited-chromium/test-failed-1.png`

## Isolated reproduction
Used a temporary test under `/tmp/whiteboard-resize-diagnostic/` (no repository test/source modified). It seeded a single `storedData` shape into the existing board store, authenticated using the repository's `loginAs` helper, selected the shape, recorded element geometry, and replayed the original move/down/move/up pattern. Playwright trace was enabled. Exact result: **1 passed in 5.0s**.

Measurements from the diagnostic log:

- Before: shape bounding box `{x:360,y:260,width:170,height:118}`; resize handle `{x:523,y:371,width:12,height:12}`; stored width/height `170×118`; world transform identity.
- Pointer: start `{x:529,y:377}` (handle center), end `{x:583,y:411}`.
- Timing from test start: geometry ~1907 ms; pointer positioned ~2010 ms; down ~2024 ms; six-step move completed ~2810 ms; mouse up ~2976 ms; persisted after-state measured ~3530 ms.
- After: shape box `{x:360,y:260,width:224,height:152}`; handle `{x:577,y:405,width:12,height:12}`; persisted item dimensions `224×152`; transform unchanged.

The resize therefore reached the intended corner and persisted a width increase of 54px and height increase of 34px. The action sequence's requested endpoint was not the same as a pure +60/+40 delta because the app applies its own aspect-ratio/geometry rules, but the resulting dimensions grew as expected.

Evidence artifacts:
- `WHITEBOARD-RESIZE-TRACE.zip` — Playwright trace from passing isolated reproduction.
- `WHITEBOARD-RESIZE-BEFORE.png` and `WHITEBOARD-RESIZE-AFTER.png` — browser screenshots immediately before/after drag.

## Diagnostic setup issue encountered
An initial isolated attempt did not authenticate the page before clicking the item. The item was inert and that attempt timed out at `locator.click()` before any resize interaction. It is not evidence of an application defect. The diagnostic was corrected to use the existing `loginAs` helper, after which the single-item resize scenario passed.

## Independent test comparison
Existing coverage independently verifies:
- shape resize and undo in `tests/boards-flowchart.spec.js` (`resizing a shape then Ctrl+Z restores its size`);
- visible shape resize handle and actual shape width increase (`resize handle is visible but small on a selected shape, and resize still works`);
- resize behavior for connector-attached shapes;
- sticky resize and selection-toolbar alignment in `tests/boards-tools.spec.js`;
- cancellation rollback and recovery for an item resize in `BoardCanvas.access.test.js`.

The isolated pass supplements these and demonstrates the `storedData` subtype can resize. The original aggregate test may be doing enough work before this action to expose a browser/test budget issue, and the saved original artifact did not include a trace capable of resolving its internal event sequence.

## Root cause and next action
Classification: **test synchronization / aggregate test budget sensitivity is the best-supported cause; stale geometry and app resize logic are not supported by the isolated evidence.** The standalone geometry is fresh immediately before the drag, resize handle is hit, browser interaction completes under one second, and the persisted dimensions change. A browser scheduling stall in the original aggregate run remains possible but was not reproduced.

Smallest safe next action: retain all functional assertions and, if desired, split the heavy all-shape silhouette creation/geometry assertions from the resize interaction into independent test cases so they do not consume one shared 30-second test budget. Use locator/state-based waits and capture traces on failure. Do not weaken the width assertion or raise timeouts simply to mask failure. No production code change is indicated by this diagnostic.
