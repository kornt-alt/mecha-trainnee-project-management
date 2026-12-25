// frontend/src/components/boards/boardTypes.test.js — Pencil stroke settings (Phase: drawing tools).
//
// The renderer derives every stroke's appearance from values stored on the drawing item itself, so
// these helpers must be pure and deterministic: changing a setting later may never restyle old strokes.
import {
  DEFAULT_PEN_COLOR, DEFAULT_PEN_WIDTH, MAX_PEN_WIDTH, MIN_PEN_WIDTH, PEN_STYLES,
  clampPenWidth, normalizePenColor, penDashArray, resolvePenStyle,
} from './boardTypes';

describe('resolvePenStyle', () => {
  it('returns the requested tip', () => {
    expect(resolvePenStyle('marker')).toBe(PEN_STYLES.marker);
    expect(resolvePenStyle('highlighter')).toBe(PEN_STYLES.highlighter);
  });

  it('falls back to the plain pen for unknown or missing values (older saved strokes)', () => {
    expect(resolvePenStyle(undefined)).toBe(PEN_STYLES.pen);
    expect(resolvePenStyle(null)).toBe(PEN_STYLES.pen);
    expect(resolvePenStyle('nope')).toBe(PEN_STYLES.pen);
  });

  it('gives the marker a visibly broader, softer tip than the ballpoint', () => {
    expect(PEN_STYLES.marker.widthFactor).toBeGreaterThan(1);
    expect(PEN_STYLES.marker.opacity).toBeLessThan(1);
  });
});

describe('free colour selection', () => {
  it('accepts any six-digit hex colour and normalises case', () => {
    expect(normalizePenColor('#00C2A8')).toBe('#00c2a8');
    expect(normalizePenColor('#123abc')).toBe('#123abc');
  });

  it('falls back to the default for malformed or missing values', () => {
    for (const v of ['', null, undefined, 'red', '#fff', '#gggggg', '#12345']) {
      expect(normalizePenColor(v)).toBe(DEFAULT_PEN_COLOR);
    }
  });
});

describe('clampPenWidth', () => {
  it('honours an exact numeric width, even at fractional precision', () => {
    expect(clampPenWidth(7.5)).toBe(7.5);
    expect(clampPenWidth(12.3)).toBe(12.3);
  });

  it('clamps to the supported min/max and falls back on invalid input', () => {
    expect(clampPenWidth(-3)).toBe(MIN_PEN_WIDTH);
    expect(clampPenWidth(999)).toBe(MAX_PEN_WIDTH);
    expect(clampPenWidth('abc')).toBe(DEFAULT_PEN_WIDTH);
    expect(clampPenWidth('')).toBe(DEFAULT_PEN_WIDTH);
  });
});

describe('penDashArray', () => {
  it('gives solid tips no dash at all', () => {
    for (const id of ['pen', 'marker', 'highlighter']) expect(penDashArray(id, 3.5)).toBe('');
  });

  it('scales the dash with the stroke width so thick strokes still look dashed', () => {
    const widths = [1, 3.5, 6, 10, 40].map((w) => penDashArray('pencil', w));
    expect(new Set(widths).size).toBe(5);
    widths.forEach((d) => expect(d).toMatch(/^\d+ \d+$/));
    const nums = widths.map((d) => Number(d.split(' ')[0]));
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
  });

  it('never produces a gap narrower than the stroke, which would read as a solid line', () => {
    for (const w of [1, 2, 3.5, 6, 10, 40]) {
      const [dash, gap] = penDashArray('pencil', w).split(' ').map(Number);
      expect(gap).toBeGreaterThanOrEqual(w);
      expect(dash).toBeGreaterThan(gap);
    }
  });

  it('is deterministic for the same style and width, so a saved stroke re-renders identically', () => {
    expect(penDashArray('pencil', 6)).toBe(penDashArray('pencil', 6));
  });

  it('treats a missing or invalid width as the default rather than emitting NaN', () => {
    expect(penDashArray('pencil', undefined)).toBe(penDashArray('pencil', DEFAULT_PEN_WIDTH));
    expect(penDashArray('pencil', '')).toBe(penDashArray('pencil', DEFAULT_PEN_WIDTH));
    expect(penDashArray('pencil', 'abc')).toMatch(/^\d+ \d+$/);
    // Zero is a valid number, clamped to the smallest usable width rather than the default.
    expect(penDashArray('pencil', 0)).toBe(penDashArray('pencil', MIN_PEN_WIDTH));
  });
});
