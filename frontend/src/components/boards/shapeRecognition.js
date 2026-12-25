// frontend/src/components/boards/shapeRecognition.js — Conservative geometry recognition for held pencil strokes.

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pathFrom = (points, close = false) => `${points.map(([x, y], index) => `${index ? 'L' : 'M'} ${x} ${y}`).join(' ')}${close ? ' Z' : ''}`;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const simplifyPolyline = (points, tolerance) => {
  if (points.length <= 2) return points;
  const start = points[0]; const end = points[points.length - 1];
  const dx = end[0] - start[0]; const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  let farthest = -1; let farthestIndex = -1;
  points.slice(1, -1).forEach((point, offset) => {
    const t = lengthSquared ? clamp(((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared, 0, 1) : 0;
    const nearest = [start[0] + t * dx, start[1] + t * dy];
    const deviation = distance(point, nearest);
    if (deviation > farthest) { farthest = deviation; farthestIndex = offset + 1; }
  });
  if (farthest <= tolerance) return [start, end];
  return [...simplifyPolyline(points.slice(0, farthestIndex + 1), tolerance).slice(0, -1), ...simplifyPolyline(points.slice(farthestIndex), tolerance)];
};

// A deterministic, deliberately conservative recognizer. It consumes canvas/world coordinates and
// returns a drawing-compatible path plus polyline points so legacy persistence and erasing still work.
export function recognizeHeldShape(points) {
  if (!Array.isArray(points) || points.length < 8) return null;
  const xs = points.map(([x]) => x); const ys = points.map(([, y]) => y);
  const minX = Math.min(...xs); const maxX = Math.max(...xs); const minY = Math.min(...ys); const maxY = Math.max(...ys);
  const width = maxX - minX; const height = maxY - minY;
  const diagonal = Math.hypot(width, height);
  if (diagonal < 24) return null;
  const start = points[0]; const end = points[points.length - 1];
  const closed = distance(start, end) <= Math.max(12, diagonal * 0.18);
  const length = points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0);
  if (length > diagonal * 5.5) return null;

  // Open paths may end at the arrow tip or at the second wing. Require the common
  // tip/wing/tip/wing trace before classifying an arrow; a bent line alone is insufficient.
  if (!closed) {
    const chord = distance(start, end);
    if (chord < 20) return null;
    if (points.length >= 6) {
      // Collapse dense pointer samples while preserving genuine turns. This arrow trace is
      // intentionally tail-to-tip; tip-to-tail drawing remains freehand until supported explicitly.
      const arrowTrace = simplifyPolyline(points, Math.max(2, diagonal * 0.025));
      if (arrowTrace.length >= 5) {
        const tip = arrowTrace[arrowTrace.length - 2];
        const wingA = arrowTrace[arrowTrace.length - 3];
        const wingB = arrowTrace[arrowTrace.length - 1];
        const shaftLength = distance(start, tip);
        const wingLengthA = distance(tip, wingA);
        const wingLengthB = distance(tip, wingB);
        const shaftAngle = Math.atan2(tip[1] - start[1], tip[0] - start[0]);
        const wingAngles = [Math.atan2(wingA[1] - tip[1], wingA[0] - tip[0]), Math.atan2(wingB[1] - tip[1], wingB[0] - tip[0])];
        const signedWingAngles = wingAngles.map((angle) => Math.atan2(Math.sin(angle - shaftAngle - Math.PI), Math.cos(angle - shaftAngle - Math.PI)));
        const angleFromShaft = signedWingAngles.map(Math.abs);
        const oppositeSides = signedWingAngles[0] * signedWingAngles[1] < 0;
        const plausibleWings = [wingLengthA, wingLengthB].every((wingLength) => wingLength >= Math.max(5, shaftLength * 0.04) && wingLength <= shaftLength * 0.4);
        if (shaftLength >= 20 && plausibleWings && oppositeSides && angleFromShaft.every((angle) => angle > 0.2 && angle < 1.35)) {
          return { kind: 'arrow', path: `${pathFrom([start, tip])} M ${wingA[0]} ${wingA[1]} L ${tip[0]} ${tip[1]} L ${wingB[0]} ${wingB[1]}`, points: [start, tip, wingA, tip, wingB] };
        }
      }
    }

    const pathLength = points.slice(1).reduce((sum, point, index) => sum + distance(points[index], point), 0);
    const maxDeviation = points.reduce((max, point) => {
      const dx = end[0] - start[0]; const dy = end[1] - start[1];
      return Math.max(max, Math.abs(dy * point[0] - dx * point[1] + end[0] * start[1] - end[1] * start[0]) / chord);
    }, 0);
    if (pathLength / chord > 1.28 || maxDeviation > Math.max(4, chord * 0.045)) return null;
    return { kind: 'line', path: pathFrom([start, end]), points: [start, end] };
  }

  // Closed shapes require meaningful width, height, and perimeter in addition to the size gate.
  if (width < 8 || height < 8 || length < diagonal * 1.1) return null;
  // Closed shapes require modest path efficiency and enough area; scribbles fail these gates.
  const perimeter = 2 * (width + height);
  if (length > perimeter * 1.65) return null;
  const aspect = width / height;
  const center = [(minX + maxX) / 2, (minY + maxY) / 2];
  const ellipsePath = `M ${center[0]} ${minY} C ${maxX} ${minY} ${maxX} ${maxY} ${center[0]} ${maxY} C ${minX} ${maxY} ${minX} ${minY} ${center[0]} ${minY} Z`;
  const ellipseSamples = Array.from({ length: 33 }, (_, i) => {
    const angle = (Math.PI * 2 * i) / 32;
    return [center[0] + (width / 2) * Math.cos(angle), center[1] + (height / 2) * Math.sin(angle)];
  });
  const radialErrors = points.map(([x, y]) => Math.abs(Math.hypot((x - center[0]) / (width / 2), (y - center[1]) / (height / 2)) - 1));
  const ellipseError = radialErrors.reduce((sum, error) => sum + error, 0) / radialErrors.length;
  if (ellipseError < 0.1) return { kind: Math.abs(aspect - 1) < 0.18 ? 'circle' : 'ellipse', path: ellipsePath, points: ellipseSamples };

  const corners = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
  const rectBoundaryError = points.reduce((sum, [x, y]) => sum + Math.min(Math.abs(x - minX), Math.abs(x - maxX), Math.abs(y - minY), Math.abs(y - maxY)), 0) / points.length;
  const crosses = (a, b, c, d) => {
    const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;
  };
  const selfIntersects = points.some((point, index) => points.slice(index + 2, -1).some((other, offset) => crosses(point, points[index + 1], other, points[index + offset + 3])));
  if (selfIntersects) return null;
  if (rectBoundaryError < diagonal * 0.035 && aspect > 0.25 && aspect < 4) {
    return { kind: 'rectangle', path: pathFrom([...corners, corners[0]], true), points: [...corners, corners[0]] };
  }

  const pointSegmentDistance = (point, a, b) => {
    const dx = b[0] - a[0]; const dy = b[1] - a[1];
    const t = clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / Math.max(1, dx * dx + dy * dy), 0, 1);
    return distance(point, [a[0] + t * dx, a[1] + t * dy]);
  };
  const triangle = [[center[0], minY], [maxX, maxY], [minX, maxY]];
  const triangleError = points.reduce((sum, point) => sum + Math.min(...triangle.map((vertex, i) => pointSegmentDistance(point, vertex, triangle[(i + 1) % 3]))), 0) / points.length;
  if (triangleError < diagonal * 0.11) {
    const closedTriangle = [...triangle, triangle[0]];
    return { kind: 'triangle', path: pathFrom(closedTriangle), points: closedTriangle };
  }
  return null;
}
