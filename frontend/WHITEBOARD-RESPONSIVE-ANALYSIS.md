# Whiteboard supplemental responsive-run failure analysis

**Mode:** Read-only. No tests were rerun and no files/Git state/services were changed during this analysis.  
**Source of the run summary:** `WHITEBOARD-FINAL-QA.md` reports 67 passed / 6 failed in the supplemental command. The Playwright `test-results/.last-run.json` currently reflects a later passing run, and the HTML report is dated December 4, 2026. The supplemental run's individual failure contexts and failure screenshots are no longer in `test-results/`. `/tmp/mecha-step5-shots` contains responsive screenshots from that run, but these show page surfaces and do not record assertion errors or the exact geometry of the failed toolbar control.

## Failure-by-failure findings

### 1–3. Project Workspace board-count text mismatch (three viewport cases)

The final report records the same expectation/actual mismatch at desktop, tablet, and mobile:

- **Exact assertion:** `tests/boards-responsive.spec.js:80`: `expect(page.getByTestId('project-boards-count')).toHaveText('2 บอร์ด')`.
- **Observed actual:** Playwright output recorded the element text as `2` while expected text was `2 บอร์ด`.
- **Viewports:** desktop `1280×720`, tablet `768×1024`, mobile `390×844` (declared at lines 14–18; test loop at line 68).
- **UI state:** project `1` page, `project-boards-panel` visible, seeded project boards include two linked entries. In `ProjectBoardsPanel.js:82`, the badge intentionally renders `{boards.length}` and no “บอร์ด” suffix.
- **Classification:** **Incorrect test expectation**, not a responsive UI defect. The rendered count is correct; the assertion asks for extra visible text not present in the component. The same text assertion fails independently at all three viewport sizes.
- **Smallest fix recommendation:** Assert exact `2` for the count badge (or change the product copy only if a suffix is a deliberate product requirement). Do not change responsive CSS for this failure.

The screenshots `desktop-workspace.png`, `tablet-workspace.png`, and `mobile-workspace.png` in `/tmp/mecha-step5-shots` show the responsive workspace surface. They do not prove/record the Playwright assertion by themselves; the assertion and actual text come from the saved run output summarized in `WHITEBOARD-FINAL-QA.md`.

### 4. Mobile toolbar reachability — auto-arrange control

- **Exact assertion:** `tests/boards-tools.spec.js:1181` inside `expectPointerReachability`; `expect(targets.filter((target) => !target.reachable)).toEqual([])`. The browser output identifies the failing element as `{control: "เรียงกริดอัตโนมัติ", reachable: false}`.
- **Viewport:** `390×844` (the matching case is defined at line 1199).
- **UI state:** the test had opened Boards, created a board, entered the canvas, selected the Select tool (`s`), and checked pointer reachability for `.board-top-left input, .board-top-left button, .board-top-right button`; the unreachable element was the auto-arrange button.
- **Meaning of `reachable:false`:** the assertion combines nonzero dimensions, all bounds within the viewport, and `element.contains(document.elementFromPoint(center))`. Saved output does not reveal which subcondition failed (off-screen, zero size, or center hit-test obstruction). The current JSX places the control in `.board-top-left` at `BoardCanvas.js:1767`; the test failure is genuine evidence it failed the test's pointer-reachability contract at mobile size.
- **Classification:** **Likely genuine mobile usability/layout defect**, not an incorrect text/selector expectation. Exact clipping/occlusion mechanism is **not proven** because the test failure screenshot/context for this run is missing.
- **Smallest fix recommendation:** In an authorized follow-up, inspect the auto-arrange button's measured bounds and `elementFromPoint` at `390×844`; then make the top-left toolbar wrap/scroll or move this control into an accessible compact/overflow menu. Preserve access to the function and retest pointer hit-testing. Do not hide/remove the control merely to satisfy the assertion.

### 5–6. Remaining two failed tests — evidence unavailable

- **Exact assertions:** Not recoverable from currently available artifacts. The final report supplies only aggregate `67 passed, 6 failed`, plus the three count mismatches and the mobile auto-arrange failure described above. The report did not preserve the full Playwright terminal output. `test-results/` has no matching failure directories or screenshots now, `.last-run.json` says `passed` with no failed test IDs, and the HTML report predates the supplemental run.
- **Viewport/UI state:** Cannot be established for these two failures from the available records.
- **Classification:** **Inconclusive.** Assigning causes or viewports would be speculation.
- **Smallest next step:** Recover the original terminal transcript/archived Playwright output if available. Otherwise, only a newly authorized run with retained failure contexts/screenshots can identify these failures; this analysis did not rerun them.

## Overall assessment

At least four failures are identifiable: three are a count-label assertion mismatch, and one is a mobile pointer-reachability failure that is likely a UI issue. The other two cannot be analyzed responsibly without their failure names, assertions, and contexts. Thus, the supplemental result cannot be reduced to “six test bugs” or “six product defects”; two causes remain unknown. No implementation or test recommendation above was applied.
