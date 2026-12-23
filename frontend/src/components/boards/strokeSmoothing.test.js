// frontend/src/components/boards/strokeSmoothing.test.js — Freehand stroke stabilisation.
//
// Smoothing must be deterministic, keep the endpoints on the pointer path, and resist long jumps so a
// fast flick does not tear the stroke away from the cursor. Existing saved strokes are plain path data
// and are never re-processed by these helpers.
import { SMOOTHING_DEFAULT, SMOOTHING_MAX, SMOOTHING_MIN, clampSmoothing, smoothPoints, toStrokePath } from './strokeSmoothing';

const pts = (...pairs) => pairs.map(([x, y]) => [x, y]);

describe('clampSmoothing', () => {
  it('uses a sensible default and clamps to the supported range', () => {
    expect(clampSmoothing(undefined)).toBe(SMOOTHING_DEFAULT);
    expect(clampSmoothing(-2)).toBe(SMOOTHING_MIN);
    expect(clampSmoothing(9)).toBe(SMOOTHING_MAX);
    expect(clampSmoothing(0.7)).toBe(0.7);
  });
});

describe('smoothPoints', () => {
  it('leaves short strokes untouched so the pointer path is preserved', () => {
    const input = pts([10, 10], [30, 20], [50, 25]);
    expect(smoothPoints(input, 0.5)).toEqual(input);
  });

  it('keeps the first and last points exactly, even at maximum smoothing', () => {
    const input = pts([0, 0], [10, 12], [20, 3], [30, 18], [40, 6], [50, 20], [60, 8], [70, 22], [80, 10], [90, 25]);
    const out = smoothPoints(input, SMOOTHING_MAX);
    expect(out[0]).toEqual(input[0]);
    expect(out[out.length - 1]).toEqual(input[input.length - 1]);
  });

  it('reduces jitter without collapsing the stroke to a straight line', () => {
    const input = pts([0, 0], [10, 8], [20, -6], [30, 9], [40, -5], [50, 10], [60, -4], [70, 9], [80, 0]);
    const out = smoothPoints(input, 0.7);
    // The curve still turns: it is not flattened into the first-to-last straight line.
    expect(Math.max(...out.map((p) => Math.abs(p[1])))).toBeGreaterThan(0);
    // But the oscillation is smaller than the raw input's.
    expect(Math.max(...out.map((p) => Math.abs(p[1])))).toBeLessThan(Math.max(...input.map((p) => Math.abs(p[1]))));
  });

  it('preserves sharp turns by never moving a point beyond its neighbours', () => {
    const input = pts([0, 0], [20, 0], [40, 0], [40, 20], [40, 40], [60, 40]);
    const out = smoothPoints(input, 0.5);
    // The corner point stays in the corner quadrant — the intended shape is not rounded away.
    const corner = out[3];
    expect(corner[0]).toBeGreaterThanOrEqual(39);
    expect(corner[1]).toBeGreaterThanOrEqual(19);
  });

  it('does not detach from the pointer on a fast jump', () => {
    const input = pts([0, 0], [10, 10], [20, 20], [300, 300], [310, 310]);
    const out = smoothPoints(input, 0.6);
    // Every point stays near the raw sample that produced it; smoothing may not "lag behind" a flick.
    input.forEach((p, i) => {
      const d = Math.hypot(out[i][0] - p[0], out[i][1] - p[1]);
      expect(d).toBeLessThanOrEqual(60);
    });
  });

  it('is deterministic and does not mutate its input', () => {
    const input = pts([0, 0], [5, 7], [10, 1], [15, 9], [20, 2], [25, 11], [30, 3]);
    const copy = input.map((p) => [...p]);
    expect(smoothPoints(input, 0.6)).toEqual(smoothPoints(input, 0.6));
    expect(smoothPoints(input, 0.6)).not.toBe(input);
    expect(input).toEqual(copy);
  });
});


describe('toStrokePath', () => {
  it('uses quadratic curves for sampled freehand strokes and keeps short strokes linear', () => {
    expect(toStrokePath(pts([0, 0], [10, 10], [20, 0]))).toContain('Q');
    expect(toStrokePath(pts([0, 0], [10, 10]))).not.toContain('Q');
  });
});
