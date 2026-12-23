# Final Pre-Commit Issues — Read-only Investigation

**Verdict: PASS WITH GAPS.** This review made no source, test, or Git-state changes. The evidence was inspected from the failed Playwright context, test definitions, existing resize coverage, `package.json` diff, and `FINAL-COMMIT-READINESS.md`.

## 1. Shape resize timeout

**Exact failure:** In `tests/boards-flowchart.spec.js`, test `every shape renders its own distinct silhouette and can be edited` (line 369), after creating all shape types and successfully moving the `storedData` shape. It obtains `.board-resize-handle`'s bounding box, moves the pointer to the handle center, presses mouse down, then times out on the next `page.mouse.move(handle.x + 60, handle.y + 40, { steps: 6 })` (around line 410). Playwright reports `Test timeout of 30000ms exceeded` and `Error: mouse.move: Test timeout of 30000ms exceeded`. The saved error context is under `test-results/boards-flowchart-Flowchart-e1405-ilhouette-and-can-be-edited-chromium/error-context.md`; screenshot is `test-failed-1.png`.

The failure occurs in the shape-resize drag after prior shape-creation/movement steps; the test's 30s total test budget is exhausted during a six-step pointer move. The snapshot still shows the board, selected-item toolbar and undo control; it does not provide evidence that the resize event handler itself threw. There is no trace in the artifact directory to establish whether a pointer event stalled, the browser was overloaded, or the UI entered an interaction issue. So the artifact alone cannot conclusively classify app vs test.

**Classification:** most consistent with **test timing/setup/interaction synchronization**, not yet demonstrated as a product defect. This test performs all shape creation, geometry checks, movement, and resize sequentially under one 30-second budget. The prior QA noted the editing/persistence scenario was isolated, but this geometry test still aggregates all shape setup before resize. Independent browser tests cover shape resize with undo (`resizing a shape then Ctrl+Z restores its size`), resize handle visibility and actual resize (`resize handle is visible but small ...`), connector response to shape resize, and sticky resize/selection bar alignment. A component regression test covers pointer-cancel rollback of item resizing, not successful shape resize. Thus there is meaningful independent resize coverage, but no evidence in this invocation to distinguish browser slowness from issue in the `storedData` resize path.

**Smallest safe next action:** Inspect the existing test-failure PNG/context alongside the independent resize tests; then reproduce only the `storedData` shape resize in a narrowly isolated Playwright scenario with condition-based waits/state assertions and collect a trace. Do not simply enlarge global timeouts or weaken the resulting width assertion. If isolated resize passes, keep the functional assertions but separate heavy all-shape geometry setup from resize to avoid one test's accumulated budget; if it fails consistently, investigate app event targeting/resize behavior.

## 2. `package.json`

The entire diff adds this Jest configuration:

```json
"jest": {
  "moduleNameMapper": {
    "^react-router/dom$": "<rootDir>/node_modules/react-router/dist/development/dom-export.js"
  }
}
```

It maps `react-router/dom` to React Router's installed development `dom-export.js` entry so Jest/Cra tests can resolve the subpath import. It adds no dependency and does not change scripts, dependency versions, or runtime product behavior. Based on the observed change and successful CRA test suite invocation, it appears intentional for the recovered frontend's Jest compatibility rather than accidental. The map is coupled to the current installed React Router package internal path, so verify this target remains present after dependency updates; no dependency change is proposed. Do not revert it.

## 3. Commit scope

`FINAL-COMMIT-READINESS.md` correctly warns against committing all current work as a single broad changeset, but its count and enumeration need care: current status now includes that readiness report and this newly requested issue report. No staged changes were observed in the prior inventory. The current task's final report also becomes an untracked path. Keep all such review files without deleting them, but exclude audit artifacts from application commit by default.

### Minimum coherent Whiteboard implementation + tests candidate

The task context confirms Whiteboard features are active work. A conservative candidate (subject to user confirmation that recovered work is intended) is:

**Application files:**
- `src/components/boards/BoardCanvas.js`
- `src/components/boards/BoardsOverview.js`
- `src/components/boards/ProjectBoardsPanel.js`
- `src/components/boards/CreateBoardModal.js`
- `src/components/boards/shapeGeometry.js`
- `src/utils/boardStore.js`
- `src/utils/boardNavigation.js` (include only if actually modified; current status should be checked)
- `src/styles/boards.css`
- `src/styles/project-detail.css` (only its project board layout addition; file also contains extensive broader styles, so separate ownership/diff review is needed)
- `src/index.js` only if import changes are solely required for Whiteboard.

**Tests:**
- `tests/boards-flowchart.spec.js`
- `tests/boards-tools.spec.js`
- `tests/boards-responsive.spec.js`
- `src/components/boards/BoardCanvas.access.test.js`
- `src/components/boards/BoardCanvas.tools.test.js`
- `src/components/boards/ProjectBoardsPanel.test.js`
- `src/components/boards/shapeGeometry.test.js`
- `src/utils/boardStore.project.test.js`

`package.json` is required for recovered Jest test resolution if these tests/imports need that mapping. `src/setupTests.js` should accompany only the relevant Jest setup/test additions. The isolated resize timeout remains a browser QA gap; this is not an instruction to remove/skip its assertion.

This is only a scoped candidate, not a complete proven dependency closure; e.g. changed global tokens, board-specific modal changes, shared utilities, or imports may be prerequisites. Review diffs before a user stages. Do not add unrelated recovered settings/workload/product changes to this focused Whiteboard commit.

### Separate feature work, not part of a minimal Whiteboard commit

Settings, browser view preferences, theme/date preferences; workload deadlines; dashboard date/deactivation; projects/tasks/reports; User Management membership; project workspace global styling; session/access changes. Their paths in the prior report should form separate feature commits after product ownership and tests are reviewed. `src/context/MockDataContext.js` is validation logic, not fixture data, but is non-Whiteboard user-membership feature scope and should be in its own commit with membership tests.

### Documentation/evidence versus temporary artifacts

- **Task-required product QA documentation, if deliverable:** `WHITEBOARD-RESPONSIVE-FINAL.md`.
- **Useful optional evidence:** `WHITEBOARD-BROWSER-DIAGNOSTICS.md`, `WHITEBOARD-BROWSER-QA.md`, `WHITEBOARD-FINAL-QA.md`, `WHITEBOARD-RESPONSIVE-ANALYSIS.md`; the five `WHITEBOARD-*.png` screenshots. Include only if the team wants test evidence stored in the repository.
- **Temporary audit/report artifacts (exclude by default):** `FINAL-PRE-COMMIT-REVIEW.md`, `FINAL-COMMIT-READINESS.md`, `FINAL-COMMIT-ISSUES.md`.
- **Playwright `test-results/` outputs:** generated artifacts, not application content; don't include unless explicitly requested.

### Ownership / purpose uncertainty

Names and task history identify most paths, but Git status cannot determine authorship or intended commit. In particular, `package.json`, `src/index.js`, broad global styling (`src/index.css`, `src/styles/tokens.css`, `src/styles/project-detail.css`, `src/styles/project-modal.css`), shared project components, `src/setupTests.js`, any QA report/screenshot, and recovered non-Whiteboard feature files need explicit scope confirmation. `FINAL-COMMIT-READINESS.md` itself is a review artifact and not required runtime documentation. `CHANGELOG.md` had no status change in prior inventory.

## Recommended next step

Do not commit the entire working tree. First run an isolated, traced `storedData` resize diagnostic without altering application or test code, then decide whether the failing aggregate scenario is a test-budget issue or real interaction defect. Separately confirm the exact Whiteboard vs recovered feature commit scope; exclude generated screenshots and internal audit reports unless specifically desired. `package.json`'s Jest mapping appears required and should remain.
