// frontend/src/components/auth/EmployeeIdCard.test.js — guards the ID card layout contract:
// employee text must keep a clear corridor in front of the QR code, and fields must
// never wrap. Jest runs in jsdom without the stylesheet applied, so these assertions
// read the real rules out of styles/login.css.
import fs from 'fs';
import path from 'path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import EmployeeIdCard from './EmployeeIdCard';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CARD_WIDTH = 340;
const CARD_HEIGHT = 214;
const QR_SIZE = 54;
const QR_RIGHT_INSET = 16;
const QR_BOTTOM_INSET = 26;
const CARD_PADDING = 16;
const MIN_GUTTER = 8;

// Left edge of the QR column, measured from the card's left edge.
const QR_LEFT = CARD_WIDTH - QR_RIGHT_INSET - QR_SIZE; // 270
const QR_TOP = CARD_HEIGHT - QR_BOTTOM_INSET - QR_SIZE; // 134

const css = fs.readFileSync(path.join(__dirname, '../../styles/login.css'), 'utf8');

// Pull the declarations of the FIRST rule whose selector list contains `selector`.
function declarationsFor(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ruleRe = new RegExp(`(^|\\})\\s*([^{}]*${escaped}[^{}]*)\\{([^}]*)\\}`, 'm');
  const match = css.match(ruleRe);
  if (!match) throw new Error(`No CSS rule found for ${selector}`);

  const declarations = {};
  for (const line of match[3].split(';')) {
    const [rawProp, ...rawValue] = line.split(':');
    if (!rawProp || rawValue.length === 0) continue;
    declarations[rawProp.trim()] = rawValue.join(':').trim();
  }
  return declarations;
}

const px = (declarations, property) => parseFloat(declarations[property]);

test('the employee field rows keep a clear corridor in front of the QR code', () => {
  const field = declarationsFor('.login-idc-field');
  const inset = px(field, 'padding-right');

  expect(Number.isNaN(inset)).toBe(false);

  // Where the longest possible field value is allowed to paint.
  const textRightEdge = CARD_WIDTH - CARD_PADDING - inset;
  expect(textRightEdge).toBeLessThanOrEqual(QR_LEFT);
  expect(QR_LEFT - textRightEdge).toBeGreaterThanOrEqual(MIN_GUTTER);
});

test('the QR code keeps its dedicated box in the card corner', () => {
  const qr = declarationsFor('.login-idc-qr');

  expect(px(qr, 'right')).toBe(QR_RIGHT_INSET);
  expect(px(qr, 'bottom')).toBe(QR_BOTTOM_INSET);
  expect(px(qr, 'width')).toBe(QR_SIZE);
  expect(px(qr, 'height')).toBe(QR_SIZE);
});

test('the info column starts below the header and above the QR band', () => {
  const info = declarationsFor('.login-idc-info');

  expect(px(info, 'top')).toBeLessThan(QR_TOP);
});

for (const selector of ['.login-idc-name', '.login-idc-position', '.login-idc-field b', '.login-idc-partial-value']) {
  test(`${selector} stays on a single line`, () => {
    const rule = declarationsFor(selector);

    expect(rule['white-space']).toBe('nowrap');
  });
}

test('long employee names are ellipsised instead of pushing the layout', () => {
  const name = declarationsFor('.login-idc-name');

  expect(name['text-overflow']).toBe('ellipsis');
  expect(name.overflow).toBe('hidden');
});

test('the employee photo keeps the avatar aspect ratio (no letterboxing)', () => {
  // The SVG uses viewBox "0 0 84 130". If the frame's ratio drifts the drawing
  // letterboxes and leaves transparent gutters down the sides.
  const photo = declarationsFor('.login-idc-photo');
  const ratio = px(photo, 'width') / px(photo, 'height');

  expect(ratio).toBeCloseTo(84 / 130, 5);
});

test('the employee photo stops above the footer stripe', () => {
  const photo = declarationsFor('.login-idc-photo');
  const stripeHeight = px(declarationsFor('.login-idc-stripe'), 'height');
  const photoBottom = px(photo, 'top') + px(photo, 'height');

  expect(photoBottom).toBeLessThanOrEqual(CARD_HEIGHT - stripeHeight);
});

function mountCard(employee) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<EmployeeIdCard employee={employee} />));
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

test('renders the abbreviated position while the employee object keeps the full title', () => {
  const employee = {
    id: 'emp-001',
    name: 'Kittipat Samran',
    position: 'Production Engineer',
    department: 'PRODUCTION ENGINEER',
    tone: '#60a5fa',
  };
  const view = mountCard(employee);

  expect(view.container.querySelector('.login-idc-position').textContent).toBe('PE');
  expect(view.container.querySelector('.login-idc-name').textContent).toBe('Kittipat Samran');
  // Departments are abbreviated too (see the dedicated department tests below).
  expect(view.container.querySelector('.login-idc-field b').textContent).toBe('PE');
  // The source data must be untouched; only the card's presentation changes.
  expect(employee.position).toBe('Production Engineer');
  expect(employee.department).toBe('PRODUCTION ENGINEER');

  view.unmount();
});

test('falls back to the full title for an unmapped position', () => {
  const employee = {
    id: 'emp-002',
    name: 'Napat Chaiyaphon',
    position: 'Head of R&D',
    department: 'Mechanical',
    tone: '#7dd3fc',
  };
  const view = mountCard(employee);

  expect(view.container.querySelector('.login-idc-position').textContent).toBe('Head of R&D');

  view.unmount();
});

test('both Manager titles display PM as specified', () => {
  for (const position of ['Production Manager', 'Project Manager']) {
    const view = mountCard({ id: 'emp-003', name: 'Test', position, department: 'PE', tone: '#93c5fd' });
    expect(view.container.querySelector('.login-idc-position').textContent).toBe('PM');
    view.unmount();
  }
});

test('exposes the full position title to screen readers without changing the visible text', () => {
  const view = mountCard({
    id: 'emp-001', name: 'Kittipat Samran', position: 'Production Engineer',
    department: 'PRODUCTION ENGINEER', tone: '#60a5fa',
  });
  const el = view.container.querySelector('.login-idc-position');

  // Visible text stays abbreviated...
  expect(el.textContent).toBe('PE');
  // ...while assistive tech gets the original title.
  expect(el.getAttribute('title')).toBe('Production Engineer');
  expect(el.getAttribute('aria-label')).toBe('Production Engineer');

  view.unmount();
});

test('an empty position renders nothing rather than the text "undefined"', () => {
  for (const position of [undefined, null, '', '   ']) {
    const view = mountCard({ id: 'emp-004', name: 'No Role', position, department: 'PE', tone: '#a5b4fc' });
    const el = view.container.querySelector('.login-idc-position');

    expect(el.textContent).toBe('');
    expect(el.textContent).not.toContain('undefined');
    // No stale accessible label when there is no title to announce.
    expect(el.hasAttribute('title')).toBe(false);
    expect(el.hasAttribute('aria-label')).toBe(false);

    view.unmount();
  }
});

test('renders the abbreviated department while the employee object keeps the full name', () => {
  const employee = {
    id: 'emp-001', name: 'Kittipat Samran', position: 'Trainee',
    department: 'PRODUCTION ENGINEER', tone: '#60a5fa',
  };
  const view = mountCard(employee);
  const el = view.container.querySelectorAll('.login-idc-field b')[0];

  expect(el.textContent).toBe('PE');
  // The source record must be untouched.
  expect(employee.department).toBe('PRODUCTION ENGINEER');
  // Full name still reaches assistive tech.
  expect(el.getAttribute('title')).toBe('PRODUCTION ENGINEER');
  expect(el.getAttribute('aria-label')).toBe('PRODUCTION ENGINEER');

  view.unmount();
});

test('employee id is not abbreviated', () => {
  const view = mountCard({
    id: 'emp-001', name: 'Kittipat Samran', position: 'Trainee',
    department: 'PRODUCTION ENGINEER', tone: '#60a5fa',
  });
  const idField = view.container.querySelectorAll('.login-idc-field b')[1];

  expect(idField.textContent).toBe('emp-001');

  view.unmount();
});

test('an unknown department falls back to its full name', () => {
  const view = mountCard({
    id: 'emp-002', name: 'Napat Chaiyaphon', position: 'Software Developer',
    department: 'Head of R&D', tone: '#7dd3fc',
  });

  expect(view.container.querySelectorAll('.login-idc-field b')[0].textContent).toBe('Head of R&D');

  view.unmount();
});

test('an empty department renders nothing rather than the text "undefined"', () => {
  for (const department of [undefined, null, '', '   ']) {
    const view = mountCard({ id: 'emp-004', name: 'No Dept', position: 'Trainee', department, tone: '#a5b4fc' });
    const el = view.container.querySelectorAll('.login-idc-field b')[0];

    expect(el.textContent).toBe('');
    expect(el.textContent).not.toContain('undefined');
    expect(el.hasAttribute('title')).toBe(false);
    expect(el.hasAttribute('aria-label')).toBe(false);

    view.unmount();
  }
});
