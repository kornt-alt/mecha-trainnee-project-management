// frontend/src/components/boards/smartGuides.js — Pure alignment/spacing guide + snapping geometry.
//
// Smart Guides keep the canvas free-positioning: while an object is dragged, its edges and centre are
// compared with every other object. When they line up (or nearly line up) a temporary guide is shown
// and, inside a small threshold, the drag is nudged so the edges/centres sit exactly. Outside the
// threshold movement is untouched. Nothing here touches React or the DOM — the canvas layer renders
// whatever this returns and clears it on release.

// Snap when an edge/centre is within this many *world* pixels of another object's edge/centre.
export const SNAP_THRESHOLD = 6;
// A spacing guide is shown when the gap on both sides matches within this many world pixels.
export const SPACING_THRESHOLD = 6;

const edges = (o) => ({
  left: o.x,
  right: o.x + o.width,
  cx: o.x + o.width / 2,
  top: o.y,
  bottom: o.y + o.height,
  cy: o.y + o.height / 2,
});

// The single best horizontal snap for `moving` against `others`. Compares left/centre/right of the
// moving box with left/centre/right of every other box and returns the smallest correction within the
// threshold, plus the guide line to draw. Returns null when nothing is close enough (free movement).
function bestSnap(moving, others, axis, threshold) {
  const m = edges(moving);
  const mKeys = axis === 'x' ? ['left', 'cx', 'right'] : ['top', 'cy', 'bottom'];
  let best = null;
  others.forEach((o) => {
    const e = edges(o);
    mKeys.forEach((mk) => {
      const delta = e[mk] - m[mk];
      if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) {
        // The guide spans both objects along the *other* axis so it reads as a shared alignment line.
        const otherStart = axis === 'x' ? o.y : o.x;
        const otherEnd = axis === 'x' ? o.y + o.height : o.x + o.width;
        const moveStart = axis === 'x' ? moving.y : moving.x;
        const moveEnd = axis === 'x' ? moving.y + moving.height : moving.x + moving.width;
        const start = Math.min(otherStart, moveStart);
        const end = Math.max(otherEnd, moveEnd);
        const line = axis === 'x'
          ? { axis: 'x', pos: e[mk], start, end }
          : { axis: 'y', pos: e[mk], start, end };
        best = { delta, line, kind: mk === 'cx' || mk === 'cy' ? 'center' : 'edge' };
      }
    });
  });
  if (!best) return null;
  return { delta: best.delta, line: best.line, kind: best.kind };
}

// Equal-spacing guides: when the gap between the moving box and one neighbour equals the gap between
// that neighbour and a third box (within the threshold), return the two spacing lines to draw. Only
// horizontal or vertical gaps on a shared row/column are considered.
function spacingGuides(moving, others, axis, threshold) {
  const sizeKey = axis === 'x' ? 'width' : 'height';
  const posKey = axis === 'x' ? 'x' : 'y';
  const crossPos = axis === 'x' ? 'y' : 'x';
  const crossSize = axis === 'x' ? 'height' : 'width';
  const mSize = moving[sizeKey];
  const mPos = moving[posKey];
  const results = [];
  // Only the *other* boxes, sorted by their position along the axis. The moving box is excluded so it
  // can sit between two neighbours and produce equal-gap guides.
  const sorted = others.filter((o) => o !== moving).sort((a, b) => a[posKey] - b[posKey]);
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const c = sorted[i + 1];
    // Moving box sits between a and c: gap a→moving ≈ gap moving→c.
    const aEnd = a[posKey] + a[sizeKey];
    const cStart = c[posKey];
    const gap1 = mPos - aEnd;
    const gap2 = cStart - (mPos + mSize);
    if (gap1 >= -threshold && gap2 >= -threshold && Math.abs(gap1 - gap2) <= threshold) {
      const mid1 = aEnd + gap1 / 2;
      const mid2 = mPos + mSize + gap2 / 2;
      const c1 = Math.min(a[crossPos], moving[crossPos], c[crossPos]);
      const c2 = Math.max(a[crossPos] + a[crossSize], moving[crossPos] + moving[crossSize], c[crossPos] + c[crossSize]);
      const g1 = axis === 'x' ? { axis: 'x', pos: mid1, start: c1, end: c2, kind: 'spacing' } : { axis: 'y', pos: mid1, start: c1, end: c2, kind: 'spacing' };
      const g2 = axis === 'x' ? { axis: 'x', pos: mid2, start: c1, end: c2, kind: 'spacing' } : { axis: 'y', pos: mid2, start: c1, end: c2, kind: 'spacing' };
      results.push(g1, g2);
    }
  }
  return results;
}

// Compute snapping + guides for a proposed move of `moving` (a box with x/y/width/height) against
// `others`. Returns { x, y, guides } where x/y are the (possibly snapped) top-left coordinates and
// guides is the list of line descriptors to render. An empty guides list means free movement.
export function computeSmartGuides(moving, others, threshold = SNAP_THRESHOLD) {
  const othersArr = Array.isArray(others) ? others : [];
  let x = moving.x;
  let y = moving.y;
  const guides = [];

  const sx = bestSnap({ ...moving, x }, othersArr, 'x', threshold);
  if (sx) { x += sx.delta; guides.push(sx.line); }
  const sy = bestSnap({ ...moving, y }, othersArr, 'y', threshold);
  if (sy) { y += sy.delta; guides.push(sy.line); }

  // Spacing guides are computed against the snapped position and shown in addition to alignment
  // guides: they mark equal gaps even when the boxes are not edge-aligned.
  const snapped = { ...moving, x, y };
  guides.push(...spacingGuides(snapped, othersArr, 'x', SPACING_THRESHOLD));
  guides.push(...spacingGuides(snapped, othersArr, 'y', SPACING_THRESHOLD));

  return { x, y, guides };
}

// True when an endpoint pair is (near) horizontal or vertical — used to show straight-connector
// guidance. `tol` is the pixel tolerance for "perfectly" aligned.
export function isStraight(a, b, tol = 1.5) {
  return Math.abs(a.y - b.y) <= tol || Math.abs(a.x - b.x) <= tol;
}