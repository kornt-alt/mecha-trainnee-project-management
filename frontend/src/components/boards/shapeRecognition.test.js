// frontend/src/components/boards/shapeRecognition.test.js — Conservative held-shape classification.
import { recognizeHeldShape } from './shapeRecognition';

const sample = (points, count = 24) => Array.from({ length: count }, (_, index) => {
  const t = index / (count - 1) * (points.length - 1);
  const segment = Math.min(points.length - 2, Math.floor(t));
  const ratio = t - segment;
  return [points[segment][0] + (points[segment + 1][0] - points[segment][0]) * ratio, points[segment][1] + (points[segment + 1][1] - points[segment][1]) * ratio];
});

const sampledPath = (vertices, stepsPerSegment = 5) => vertices.slice(1).reduce((path, end, segmentIndex) => {
  const start = vertices[segmentIndex];
  for (let step = 1; step <= stepsPerSegment; step += 1) {
    const t = step / stepsPerSegment;
    path.push([start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t]);
  }
  return path;
}, [vertices[0]]);

describe('recognizeHeldShape', () => {
  it('recognizes circles and ellipses', () => {
    const circle = Array.from({ length: 33 }, (_, i) => [100 + 50 * Math.cos(i * Math.PI * 2 / 32), 80 + 50 * Math.sin(i * Math.PI * 2 / 32)]);
    const ellipse = Array.from({ length: 33 }, (_, i) => [100 + 80 * Math.cos(i * Math.PI * 2 / 32), 80 + 35 * Math.sin(i * Math.PI * 2 / 32)]);
    expect(recognizeHeldShape(circle)?.kind).toBe('circle');
    expect(recognizeHeldShape(ellipse)?.kind).toBe('ellipse');
  });

  it('recognizes rectangles and triangles', () => {
    expect(recognizeHeldShape(sample([[20, 20], [140, 20], [140, 100], [20, 100], [20, 20]]))?.kind).toBe('rectangle');
    expect(recognizeHeldShape(sample([[80, 10], [145, 110], [15, 110], [80, 10]]))?.kind).toBe('triangle');
  });

  it('recognizes densely sampled arrowheads in multiple directions and rejects non-arrow paths', () => {
    const arrow = (start, tip, wingA, wingB) => sampledPath([start, tip, wingA, tip, wingB], 6);
    expect(recognizeHeldShape(arrow([0, 0], [100, 0], [85, -12], [85, 12]))?.kind).toBe('arrow');
    expect(recognizeHeldShape(arrow([100, 0], [0, 0], [15, -12], [15, 12]))?.kind).toBe('arrow');
    expect(recognizeHeldShape(arrow([0, 100], [0, 0], [-12, 15], [12, 15]))?.kind).toBe('arrow');
    expect(recognizeHeldShape(arrow([0, 0], [0, 100], [-12, 85], [12, 85]))?.kind).toBe('arrow');
    expect(recognizeHeldShape(sample([[0, 0], [100, 15]]))?.kind).toBe('line');
    expect(recognizeHeldShape(sampledPath([[0, 0], [50, 40], [100, 0]]))?.kind).not.toBe('arrow');
    expect(recognizeHeldShape(sampledPath([[0, 0], [25, 15], [50, -12], [75, 15], [100, 0]]))?.kind).not.toBe('arrow');
    // Reverse head-to-tail tracing is deliberately unsupported and must not become a reversed arrow.
    expect(recognizeHeldShape(sampledPath([[85, 12], [100, 0], [85, -12], [100, 0], [0, 0]], 6))?.kind).not.toBe('arrow');
  });

  it('recognizes horizontal, vertical, and diagonal lines while rejecting curves and degenerate strokes', () => {
    expect(recognizeHeldShape(sample([[0, 30], [100, 30]]))?.kind).toBe('line');
    expect(recognizeHeldShape(sample([[30, 0], [30, 100]]))?.kind).toBe('line');
    expect(recognizeHeldShape(sample([[0, 0], [100, 30]]))?.kind).toBe('line');
    expect(recognizeHeldShape(sample([[0, 0], [50, 5], [100, 0]]))).toBeNull();
    expect(recognizeHeldShape(sample([[0, 0], [15, 0]]))).toBeNull();
    expect(recognizeHeldShape(sampledPath([[10, 10], [10, 10], [100, 10]]))?.kind).toBe('line');
    expect(recognizeHeldShape(Array.from({ length: 20 }, () => [10, 10]))).toBeNull();
  });

  it('keeps zigzags, irregular scribbles, and short strokes as freehand', () => {
    expect(recognizeHeldShape(sample([[0, 0], [35, 20], [65, -15], [100, 5]]))).toBeNull();
    expect(recognizeHeldShape(sample([[0, 0], [80, 80], [5, 80], [90, 0], [10, 5]]))).toBeNull();
    expect(recognizeHeldShape([[0, 0], [3, 1], [5, 0]])).toBeNull();
  });
});
