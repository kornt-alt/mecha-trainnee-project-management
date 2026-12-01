# MECHA — Employee ID Card Position Abbreviations (Design)

**Date:** 2026-12-01
**Status:** Awaiting approval
**Scope:** Frontend-only, Login Modal ID card

## Intent

The Employee ID Card shows the employee's position (`Trainee`, `Mechanical Technician`,
`Automation Engineer`, …). On a 340×214px card the position line has only ~146px of
usable width, so longer titles either crowd the layout or must be truncated with an
ellipsis. Abbreviating the title on the card makes it fit cleanly and reads like the
corporate badge it imitates.

**Why:** the card is a visual credential, not a data table. Short codes suit the medium.
Full titles remain available everywhere else in the app.

## Goals

- Show an abbreviated position on the ID card only.
- Keep full position names in the underlying employee data, unchanged.
- One centralized mapping, with explicit entries rather than derived initials.
- Safe against case/whitespace differences in the data.
- Unknown positions fall back to their original text.
- No change to card layout, QR placement, or typography.

## Non-goals

- Changing positions anywhere else (`Projects`, `Layout` badge, `ProjectTeam`,
  `UserManagement`, `Workload`) — those keep full names.
- Changing employee IDs, names, or department names.
- Translating, reordering, or normalizing the underlying data.
- Backend or API changes.

## Anti-goals

- Silently mangling an unknown title into a wrong code.
- Colliding codes that make two different roles indistinguishable where it matters.
- Overflowing the QR column.

## Constraints

- Frontend only; Mock Data phase (no API).
- `frontend/build/` is protected and must not be touched.
- CSS variables from `styles/tokens.css`; no new dependencies.
- Screen text is Thai, identifiers are English.
- Existing card layout contract is guarded by
  `src/components/auth/EmployeeIdCard.test.js`.

## Approaches considered

1. **Map at the render point in `EmployeeIdCard.js`** (chosen).
   Call a pure helper on `employee.position` where the card renders it. Localized,
   one-line change, zero risk to other surfaces, trivially testable as a pure function.
2. **Abbreviate inside `LoginModal.js` when building `loginEmployees()`**.
   Rejected: that mapping feeds the whole modal, so any future use of the same object
   outside the card would silently receive codes instead of titles.
3. **Abbreviate in the shared data layer (`mockData.js`)**.
   Rejected: violates "keep original full position names in the underlying data" and
   would leak codes into Projects, Layout, and admin screens.

## Design

**New file `src/utils/positionAbbreviations.js`**

```js
export const POSITION_ABBREVIATIONS = { 'production engineer': 'PE', /* … */ };
export function abbreviatePosition(position) { … }
```

- Keys are stored **lowercased and whitespace-collapsed**; the lookup normalizes the
  input the same way, so `Production Engineer`, `production engineer`, and
  `  PRODUCTION   ENGINEER ` all resolve identically.
- Returns the matched code, or the **original input string verbatim** (not the
  normalized one) when there is no match — so an unknown title is displayed exactly as
  authored, preserving its casing.
- Non-string / empty input returns an empty string rather than throwing.
- Pure function, no React, no side effects.

**Change in `src/components/auth/EmployeeIdCard.js`**

One line: render `abbreviatePosition(employee.position)` instead of `employee.position`.
Nothing else changes — same element, same class, same typography.

### The mapping table

Your nine, plus every position present in `mockData.js` and `loginDemoEmployees.js`:

| Full | Code | | Full | Code |
|---|---|---|---|---|
| Production Engineer | PE | | Trainee | TR |
| Production Manager | PM | | Mechanical Technician | MT |
| Software Engineer | SE | | Mechanical Engineer | ME |
| Project Manager | PM | | Supervisor | SUP |
| Electrical Engineer | EE | | Software Developer | SD |
| Quality Engineer | QE | | Senior Developer | SRD |
| Human Resources | HR | | Maintenance Engineer | MCE |
| System Administrator | SA | | Full-stack Developer | FSD |
| Project Engineer | PJE | | Frontend Developer | FD |
| Production Planner | PP | | Control Engineer | CE |
| Systems Analyst | SYA | | CAD Designer | CAD |
| ML Engineer | MLE | | Automation Engineer | AE |
| Production Supervisor | PS | | Design Engineer | DE |

Two deliberate calls:

- **`Production Manager` and `Project Manager` both map to `PM`**, exactly as your table
  specified. This is normal badge convention (both roles are "PM"); the full titles stay
  distinct in the data and everywhere else in the app.
- **Near-collisions get distinct codes** so a card is not ambiguous: `Software Developer`
  → `SD` vs `Senior Developer` → `SRD`; `Frontend Developer` → `FD` vs
  `Full-stack Developer` → `FSD`; `System Administrator` → `SA` vs `Systems Analyst` →
  `SYA`.

## Testing

- Pure-function tests: each mapped position resolves to its code; case, extra spaces,
  and surrounding whitespace all resolve; unknown titles return the original string
  including its casing; `null`/`undefined`/`''` are safe.
- Data-integrity test: every `position` in `mockData.js` maps to a code of ≤3 characters
  (guards against a future title being added without a mapping).
- Component test: the card renders the code, while the `employee` object it was given
  still holds the full title.
- Existing `EmployeeIdCard.test.js` (QR corridor / nowrap / photo clearance) must stay
  green — abbreviations are strictly shorter, so the overlap guarantee strengthens.
- Full suite plus a production build into a redirected `BUILD_PATH`.

## What is left to the builder

Everything above. No open questions.
