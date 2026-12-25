# MECHA — Employee ID Card Department Abbreviation (Design)

**Date:** 2026-12-01
**Status:** Approved scope (mirrors the position-abbreviation feature)
**Scope:** Frontend-only, Login Modal ID card live preview

## Intent

The card's แผนก (department) row still shows the full name — `PRODUCTION ENGINEER`,
`Electrical & Control` — which is the longest text on the card and the one most likely to
be truncated by the ellipsis rule. The position row already shows a short code. This makes
the department row consistent with it.

**Why:** the card is a visual credential. Short codes suit it, and the department value is
the widest field on a 340×214px card.

## Key finding — the codes already exist

`data/mockData.js:29-36` already defines departments with authoritative `code` fields:

| id | name | code |
|---|---|---|
| dept-1 | PRODUCTION ENGINEER | PE |
| dept-2 | Electrical & Control | EC |
| dept-3 | Mechanical | MECH |
| dept-4 | Quality Assurance | QA |
| dept-5 | Documentation & Training | DOC |
| dept-6 | Materials & Supply Chain | MSC |

**No codes are invented.** The helper mirrors this existing convention, which keeps the
card consistent with the rest of the app's data model.

Note `PRODUCTION ENGINEER`'s code is `PE` — the same code as the `Production Engineer`
*position*. That collision is inherent to the source data (a department and a position
share the name) and is accepted, not introduced here.

## Goals

- Abbreviate the department on the ID card only.
- Reuse the existing department codes rather than inventing new ones.
- Keep full department names in employee records and on every other screen.
- Unknown departments fall back to their full name, trimmed.
- No change to card dimensions, QR position, layout, or typography.

## Non-goals

- Changing department names on Dashboard, Projects, ProjectTeam, UserManagement, Workload.
- Changing the underlying `employee.department` value or any `MOCK_DEPARTMENTS` entry.
- Backend or API changes.

## Anti-goals

- Inventing codes that disagree with `MOCK_DEPARTMENTS`.
- Leaking `Object.prototype` members as codes (the defect found in the position helper).
- Making the department row wider or allowing it to reach the QR column.

## Constraints

- Frontend only; Mock Data phase.
- `frontend/build/` protected.
- No new dependencies.
- `data/mockData.js` imports nothing, so it can be imported safely from `utils/`
  without a circular dependency. The helper imports `MOCK_DEPARTMENTS` directly so the
  codes have a single source of truth rather than being duplicated.
- Preserve all existing uncommitted work (position abbreviation feature, QR-overlap CSS fix).

## Approaches considered

1. **New `utils/departmentAbbreviations.js` importing `MOCK_DEPARTMENTS`** (chosen).
   Single source of truth for the codes, mirrors `positionAbbreviations.js`'s shape,
   independently testable, and imports nothing from React or the card.
2. **Duplicate the code table as a literal** in a new helper.
   Rejected: two tables that can silently diverge from `MOCK_DEPARTMENTS`.
3. **Thread `departmentId` through `LoginModal.loginEmployees()`** and look up by id.
   Rejected: it changes the shape of the object the modal builds, for no benefit — the
   card receives `department` by name and the lookup by name is unambiguous.
4. **Abbreviate inside `mockData.js`.**
   Rejected: violates "keep the full department value in the underlying employee data".

## Design

**New file `src/utils/departmentAbbreviations.js`**

```js
import { MOCK_DEPARTMENTS } from '../data/mockData';

export const DEPARTMENT_ABBREVIATIONS = /* built from MOCK_DEPARTMENTS name → code */;

export function abbreviateDepartment(department) { … }
```

- Built from `MOCK_DEPARTMENTS` at module load, keys normalized to lowercase with
  collapsed whitespace — same normalization as `abbreviatePosition`.
- Lookup guarded with `Object.prototype.hasOwnProperty.call` (the prototype-leak fix
  applied to the position helper).
- Miss → the **trimmed original**, preserving authored casing.
- Non-string / empty → `''`.

**Change in `src/components/auth/EmployeeIdCard.js`**

The department row mirrors the position row exactly:

```jsx
<b {...departmentA11y}>{departmentLabel}</b>
```

with `title` / `aria-label` carrying the full department name, so screen readers keep the
full value while the card shows the code — identical treatment to the position row.

## Testing

- Pure-function tests: all six known departments map to their `MOCK_DEPARTMENTS` code;
  case/whitespace normalization; unknown department returns the trimmed original;
  null/undefined/empty safe; prototype keys do not leak.
- Drift guard: every `MOCK_DEPARTMENTS` entry's code equals what the helper returns, so a
  future edit to `mockData.js` cannot silently desynchronize the card.
- Component tests: card shows the code; `employee.department` is unchanged; accessible
  name is the full department; empty department renders nothing and emits no attributes.
- Live preview test: mounting `LoginModal` and typing `emp-001`, then `emp-005`, updates
  the department code — covering the "typing an employee ID" requirement.
- Existing QR-corridor and position tests must stay green.
- Full suite plus a redirected `BUILD_PATH` production build.

## What is left to the builder

Nothing open.
