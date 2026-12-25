# Login ID Card Position Abbreviations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Display abbreviated position titles on the Login Modal's Employee ID Card, keeping full titles in the data and everywhere else.

**Architecture:** A single pure helper `abbreviatePosition()` in a new `src/utils/positionAbbreviations.js` holds an explicit lookup table keyed by normalized position text. `EmployeeIdCard.js` calls it at the one point where the position is rendered. No other component, data file, or the `LoginModal` employee mapping changes.

**Tech Stack:** React 19, react-scripts 5 (Jest + jsdom for unit tests), plain CSS.

**Spec:** `docs/superpowers/specs/2026-12-01-login-card-position-abbreviations-design.md`

## Global Constraints

- Frontend-only; Mock Data phase. No backend or API changes.
- `frontend/build/` is protected — never write into it. Verify builds with `BUILD_PATH` redirected outside the repo.
- Do not modify employee IDs, names, or department values.
- `employee.position` must retain its full value; abbreviation happens only at render time on the card.
- No new dependencies. No changes to card layout, QR position, or typography.
- Identifier names in English; comments explain *why*. First line of each new file is a comment stating the file's purpose.
- Do not commit or stage anything. Working tree changes only.
- Preserve existing uncommitted work: the QR-overlap CSS fix in `src/styles/login.css` and the untracked `src/components/auth/EmployeeIdCard.test.js`.

## Review Focus

Failure modes the spec implies but the happy-path tests do not exercise, most likely first:

1. **A position with irregular internal spacing or mixed case** from future data (e.g. `'  production   ENGINEER '`) must still resolve to `PE`, not fall back to the raw string.
2. **An unknown position with meaningful casing** (e.g. `'Head of R&D'`) must render exactly as authored — the fallback must not return a lowercased or trimmed variant.
3. **A non-string or empty position** (`undefined`, `null`, `''`) must not throw or render the literal text `undefined` on the card.
4. **A newly added position missing from the table** must degrade to the full title rather than producing a wrong or empty code.
5. **The abbreviation being applied outside the card** — a refactor that moves the call into `LoginModal`'s `loginEmployees()` would silently change Projects, Layout, and admin screens.

## Full Mapping Table (authoritative)

All 21 positions present in `data/mockData.js` and `data/loginDemoEmployees.js`, plus the
4 requested examples not currently present in data (Production Manager, Quality Engineer,
Human Resources, System Administrator). Keys are stored lowercased.

| Key (lowercase) | Code | | Key (lowercase) | Code |
|---|---|---|---|---|
| `automation engineer` | AE | | `project engineer` | PJE |
| `cad designer` | CAD | | `project manager` | PM |
| `control engineer` | CE | | `production engineer` | PE |
| `design engineer` | DE | | `production manager` | PM |
| `electrical engineer` | EE | | `production planner` | PP |
| `frontend developer` | FD | | `production supervisor` | PS |
| `full-stack developer` | FSD | | `quality engineer` | QE |
| `human resources` | HR | | `senior developer` | SRD |
| `maintenance engineer` | MCE | | `software developer` | SD |
| `mechanical engineer` | ME | | `software engineer` | SE |
| `mechanical technician` | MT | | `supervisor` | SUP |
| `ml engineer` | MLE | | `system administrator` | SA |
| `systems analyst` | SYA | | `trainee` | TR |

Deliberate collision: `production manager` and `project manager` both map to `PM`, as
specified by the requester.

---

### Task 1: Position abbreviation helper

**Files:**
- Create: `frontend/src/utils/positionAbbreviations.js`
- Test: `frontend/src/utils/positionAbbreviations.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `POSITION_ABBREVIATIONS: Record<string, string>` (lowercase key → code) and `abbreviatePosition(position: unknown) => string`.

- [ ] **Step 1: Write the failing test**

```js
// frontend/src/utils/positionAbbreviations.test.js
import { abbreviatePosition, POSITION_ABBREVIATIONS } from './positionAbbreviations';

test('maps the requested positions to their codes', () => {
  expect(abbreviatePosition('Production Engineer')).toBe('PE');
  expect(abbreviatePosition('Production Manager')).toBe('PM');
  expect(abbreviatePosition('Project Manager')).toBe('PM');
  expect(abbreviatePosition('Software Engineer')).toBe('SE');
  expect(abbreviatePosition('Electrical Engineer')).toBe('EE');
  expect(abbreviatePosition('Mechanical Engineer')).toBe('ME');
  expect(abbreviatePosition('Quality Engineer')).toBe('QE');
  expect(abbreviatePosition('Human Resources')).toBe('HR');
  expect(abbreviatePosition('System Administrator')).toBe('SA');
});

test('maps every position that exists in the mock data', () => {
  expect(abbreviatePosition('Trainee')).toBe('TR');
  expect(abbreviatePosition('Mechanical Technician')).toBe('MT');
  expect(abbreviatePosition('Supervisor')).toBe('SUP');
  expect(abbreviatePosition('Software Developer')).toBe('SD');
  expect(abbreviatePosition('Senior Developer')).toBe('SRD');
  expect(abbreviatePosition('Maintenance Engineer')).toBe('MCE');
  expect(abbreviatePosition('Full-stack Developer')).toBe('FSD');
  expect(abbreviatePosition('Frontend Developer')).toBe('FD');
  expect(abbreviatePosition('Control Engineer')).toBe('CE');
  expect(abbreviatePosition('CAD Designer')).toBe('CAD');
  expect(abbreviatePosition('Automation Engineer')).toBe('AE');
  expect(abbreviatePosition('Design Engineer')).toBe('DE');
  expect(abbreviatePosition('Project Engineer')).toBe('PJE');
  expect(abbreviatePosition('Production Planner')).toBe('PP');
  expect(abbreviatePosition('Systems Analyst')).toBe('SYA');
  expect(abbreviatePosition('ML Engineer')).toBe('MLE');
  expect(abbreviatePosition('Production Supervisor')).toBe('PS');
});

test('ignores case and irregular spacing', () => {
  expect(abbreviatePosition('production engineer')).toBe('PE');
  expect(abbreviatePosition('PRODUCTION ENGINEER')).toBe('PE');
  expect(abbreviatePosition('  production   ENGINEER ')).toBe('PE');
  expect(abbreviatePosition('Software   Engineer')).toBe('SE');
});

test('returns unknown positions unchanged, preserving their casing', () => {
  expect(abbreviatePosition('Head of R&D')).toBe('Head of R&D');
  expect(abbreviatePosition('Chief Happiness Officer')).toBe('Chief Happiness Officer');
});

test('handles missing or empty input without throwing', () => {
  expect(abbreviatePosition('')).toBe('');
  expect(abbreviatePosition('   ')).toBe('');
  expect(abbreviatePosition(null)).toBe('');
  expect(abbreviatePosition(undefined)).toBe('');
});

test('keeps Manager codes as specified while remaining distinct elsewhere', () => {
  expect(POSITION_ABBREVIATIONS['production manager']).toBe('PM');
  expect(POSITION_ABBREVIATIONS['project manager']).toBe('PM');
  expect(abbreviatePosition('Software Developer')).not.toBe(abbreviatePosition('Senior Developer'));
  expect(abbreviatePosition('Frontend Developer')).not.toBe(abbreviatePosition('Full-stack Developer'));
  expect(abbreviatePosition('System Administrator')).not.toBe(abbreviatePosition('Systems Analyst'));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && CI=true npx react-scripts test --watchAll=false --testPathPattern 'positionAbbreviations'`
Expected: FAIL — `Cannot find module './positionAbbreviations'`.

- [ ] **Step 3: Implement `abbreviatePosition` in `frontend/src/utils/positionAbbreviations.js`**

Export `POSITION_ABBREVIATIONS` with the 26 lowercase keys from the table above, and:

```js
export function abbreviatePosition(position) {
  if (typeof position !== 'string') return '';
  const normalized = position.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!normalized) return '';
  return POSITION_ABBREVIATIONS[normalized] ?? position;
}
```

The fallback returns `position` (the original argument), not `normalized`, so an unmapped
title keeps its authored casing and spacing. File's first line is a comment stating its purpose.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && CI=true npx react-scripts test --watchAll=false --testPathPattern 'positionAbbreviations'`
Expected: PASS, 6 tests.

---

### Task 2: Render the abbreviation on the card

**Files:**
- Modify: `frontend/src/components/auth/EmployeeIdCard.js:123`
- Test: `frontend/src/components/auth/EmployeeIdCard.test.js` (append)

**Interfaces:**
- Consumes: `abbreviatePosition` from Task 1.
- Produces: nothing new; card behaviour only.

- [ ] **Step 1: Write the failing test**

Append to `EmployeeIdCard.test.js`. It must import React, `createRoot`, and the component
(the file already reads CSS text at module scope; add the component imports at the top):

```js
test('renders the abbreviated position while the employee object keeps the full title', () => {
  const employee = { id: 'emp-001', name: 'Kittipat Samran', position: 'Production Engineer', department: 'PRODUCTION ENGINEER', tone: '#60a5fa' };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<EmployeeIdCard employee={employee} />));

  expect(container.querySelector('.login-idc-position').textContent).toBe('PE');
  expect(container.querySelector('.login-idc-name').textContent).toBe('Kittipat Samran');
  expect(employee.position).toBe('Production Engineer');

  act(() => root.unmount());
  container.remove();
});

test('falls back to the full title for an unmapped position', () => {
  const employee = { id: 'emp-002', name: 'Napat Chaiyaphon', position: 'Head of R&D', department: 'Mechanical', tone: '#7dd3fc' };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<EmployeeIdCard employee={employee} />));

  expect(container.querySelector('.login-idc-position').textContent).toBe('Head of R&D');

  act(() => root.unmount());
  container.remove();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && CI=true npx react-scripts test --watchAll=false --testPathPattern 'EmployeeIdCard'`
Expected: FAIL — position renders `Production Engineer`, not `PE`.

- [ ] **Step 3: Change line 123 of `EmployeeIdCard.js`**

Add `import { abbreviatePosition } from '../../utils/positionAbbreviations';` and change
`{employee.position}` to `{abbreviatePosition(employee.position)}`. Nothing else in the file changes.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && CI=true npx react-scripts test --watchAll=false --testPathPattern 'EmployeeIdCard'`
Expected: PASS, including the 9 pre-existing QR-corridor tests.

---

### Task 3: Guard the data and verify nothing leaked

**Files:**
- Test: `frontend/src/utils/positionAbbreviations.test.js` (append)

**Interfaces:**
- Consumes: `abbreviatePosition`, `POSITION_ABBREVIATIONS` from Task 1.
- Produces: nothing.

- [ ] **Step 1: Write the failing test**

```js
import fs from 'fs';
import path from 'path';

test('every position in the mock data resolves to a short code', () => {
  const source = fs.readFileSync(path.join(__dirname, '../data/mockData.js'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '../data/loginDemoEmployees.js'), 'utf8');
  const positions = [...source.matchAll(/position: '([^']*)'/g)].map((m) => m[1]);
  expect(positions.length).toBeGreaterThan(0);
  for (const position of positions) {
    const code = abbreviatePosition(position);
    expect(code).not.toBe(position);
    expect(code.length).toBeLessThanOrEqual(3);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && CI=true npx react-scripts test --watchAll=false --testPathPattern 'positionAbbreviations'`
Expected: FAIL for any position missing from the table (it currently passes only if the
table is complete — if it passes, confirm the earlier RED runs were genuinely red).

- [ ] **Step 3: No production change**

If a position is missing, add it to the table rather than weakening the assertion.

- [ ] **Step 4: Run the full suite**

Run: `cd frontend && CI=true npx react-scripts test --watchAll=false`
Expected: all suites pass, 0 failures.

- [ ] **Step 5: Production build with redirected output**

Run: `cd frontend && BUILD_PATH=/tmp/opencode/mecha-abbrev-build npx react-scripts build`
Expected: exit 0. Then confirm `git status --porcelain frontend/build` is empty.

- [ ] **Step 6: Do not commit**

Leave all changes unstaged. Report `git status --short` and `git diff --stat` verbatim.
