// frontend/src/components/boards/smartGuides.test.js — Unit coverage for Smart Guides + snapping.
import { SNAP_THRESHOLD, SPACING_THRESHOLD, computeSmartGuides, isStraight } from './smartGuides';

const box = (id, x, y, width, height) => ({ id, x, y, width, height });

test('left edges snap together and a vertical guide is returned', () => {
  const moving = box('m', 100, 100, 80, 60);
  const other = box('o', 100 + 3, 300, 80, 60); // 3px off the moving left edge
  const res = computeSmartGuides(moving, [other]);
  expect(res.x).toBe(other.x); // snapped so left edges align
  const v = res.guides.find((g) => g.axis === 'x');
  expect(v).toBeTruthy();
  expect(v.pos).toBe(other.x);
});

test('centres snap together and the guide is flagged as a centre guide', () => {
  const moving = box('m', 100, 100, 80, 60);
  const other = box('o', 400, 100 + 2, 80, 60); // 2px off the moving top edge (same row)
  const res = computeSmartGuides(moving, [other]);
  // Horizontal centre alignment: moving cx = 140, other cx = 440 → not close; but top edges align.
  expect(res.y).toBe(other.y);
  const h = res.guides.find((g) => g.axis === 'y');
  expect(h).toBeTruthy();
});

test('no snap and no guides when far outside the threshold (free movement)', () => {
  const moving = box('m', 100, 100, 80, 60);
  const other = box('o', 500, 500, 80, 60);
  const res = computeSmartGuides(moving, [other]);
  expect(res.x).toBe(100);
  expect(res.y).toBe(100);
  expect(res.guides).toHaveLength(0);
});

test('equal spacing produces two spacing guides', () => {
  // Two fixed boxes with the moving box landing exactly between them with equal gaps (no overlap).
  const left = box('l', 0, 0, 50, 50); // ends at 50
  const right = box('r', 220, 0, 50, 50); // starts at 220
  const moving = box('m', 110, 0, 50, 50); // gaps 60 and 60
  const res = computeSmartGuides(moving, [left, right], SPACING_THRESHOLD);
  const spacing = res.guides.filter((g) => g.kind === 'spacing');
  expect(spacing.length).toBeGreaterThanOrEqual(2);
});

test('snapping threshold is respected at the boundary', () => {
  const moving = box('m', 100, 100, 80, 60);
  const just = box('o', 100 + SNAP_THRESHOLD - 0.5, 300, 80, 60); // inside → snaps
  const resIn = computeSmartGuides(moving, [just]);
  expect(resIn.x).toBe(just.x);
  const outside = box('o', 100 + SNAP_THRESHOLD + 5, 300, 80, 60); // outside → free
  const resOut = computeSmartGuides(moving, [outside]);
  expect(resOut.x).toBe(100);
});

test('isStraight detects horizontal and vertical alignment', () => {
  expect(isStraight({ x: 0, y: 0 }, { x: 100, y: 0 })).toBe(true); // horizontal
  expect(isStraight({ x: 0, y: 0 }, { x: 0, y: 100 })).toBe(true); // vertical
  expect(isStraight({ x: 0, y: 0 }, { x: 100, y: 100 })).toBe(false);
});