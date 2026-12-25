// frontend/src/components/boards/strokeSmoothing.js — Pointer-path stabilisation for freehand strokes.
//
// Why this exists: raw pointer samples contain hand tremor, so a "straight" line looks wobbly. A simple
// moving average over the incoming points removes the tremor while staying cheap enough for every
// pointermove, and — crucially — it keeps the first and last sample exactly where the user pressed and
// released, so the stroke never appears to start or end away from the pointer.
//
// Saved strokes are plain SVG path data derived from these points once, at release time. Nothing here
// runs on load, so drawings that already exist are never restyled or re-smoothed.

// 0 = off (raw samples), 1 = strong. 0.55 is the point where a shaky straight line calms down without
// noticeably lagging behind a fast flick, which is what most drawing apps settle on.
export const SMOOTHING_DEFAULT = 0.55;
export const SMOOTHING_MIN = 0;
export const SMOOTHING_MAX = 1;

export function clampSmoothing(value) {
  if (value === '' || value === null || value === undefined) return SMOOTHING_DEFAULT;
  const n = Number(value);
  if (!Number.isFinite(n)) return SMOOTHING_DEFAULT;
  return Math.min(SMOOTHING_MAX, Math.max(SMOOTHING_MIN, n));
}

// A stroke needs at least a few samples before averaging means anything; below this the raw path is
// returned untouched so a short dab stays exactly under the pointer.
const MIN_POINTS = 4;

// Neighbour averaging window. Two samples either side keeps corners recognisable: a wider window
// rounds sharp turns into arcs and starts to feel like the ink is dragging behind the cursor.
const WINDOW = 2;

// Samples further apart than this are not treated as neighbours. A fast flick produces a long jump
// between samples; averaging across that gap would pull the stroke sideways, away from the pointer.
const NEIGHBOUR_MAX_DISTANCE = 40;

// Points are integer canvas coordinates; smoothing moves them by fractions of a pixel, which is more
// than enough to remove tremor at normal zoom.
export function smoothPoints(points, smoothing = SMOOTHING_DEFAULT) {
  if (!Array.isArray(points) || points.length < MIN_POINTS) return points;
  const strength = clampSmoothing(smoothing);
  if (strength === 0) return points;

  const out = [];
  for (let i = 0; i < points.length; i += 1) {
    const first = i === 0;
    const last = i === points.length - 1;
    // Endpoints are pinned: the stroke must begin and end under the actual pointer positions.
    if (first || last) { out.push([...points[i]]); continue; }

    const [x, y] = points[i];
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let k = Math.max(0, i - WINDOW); k <= Math.min(points.length - 1, i + WINDOW); k += 1) {
      const [nx, ny] = points[k];
      // Skip samples that are part of a long jump: they are not hand tremor but real fast movement.
      if (k !== i && Math.hypot(nx - x, ny - y) > NEIGHBOUR_MAX_DISTANCE) continue;
      sumX += nx;
      sumY += ny;
      count += 1;
    }
    const avgX = sumX / count;
    const avgY = sumY / count;
    // Blend towards the neighbour average instead of replacing the point outright. Full replacement
    // would round every corner; a blend keeps the intended shape while calming the tremor.
    out.push([x + (avgX - x) * strength, y + (avgY - y) * strength]);
  }
  return out;
}

// Quadratic midpoint interpolation rounds sampled jitter without moving the recorded source points.
// `pad` shifts the path into the item's local box; short paths stay linear for exact dabs and corners.
export function toStrokePath(points, offsetX = 0, offsetY = 0) {
  if (!Array.isArray(points) || !points.length) return '';
  const xy = (point) => [Math.round(point[0] + offsetX), Math.round(point[1] + offsetY)];
  const [firstX, firstY] = xy(points[0]);
  if (points.length < 3) return points.map((point, index) => {
    const [x, y] = xy(point);
    return `${index === 0 ? 'M' : 'L'} ${x} ${y}`;
  }).join(' ');
  let path = `M ${firstX} ${firstY}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const [controlX, controlY] = xy(points[index]);
    const [nextX, nextY] = xy(points[index + 1]);
    const endX = Math.round((controlX + nextX) / 2);
    const endY = Math.round((controlY + nextY) / 2);
    path += ` Q ${controlX} ${controlY} ${endX} ${endY}`;
  }
  const [lastX, lastY] = xy(points[points.length - 1]);
  return `${path} L ${lastX} ${lastY}`;
}
