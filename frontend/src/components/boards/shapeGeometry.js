// frontend/src/components/boards/shapeGeometry.js — Flowchart shape catalog and pure geometry helpers.
//
// Every flowchart shape is drawn as real SVG geometry inside the shape item's own box, so the
// rendered silhouette (not just the label) differs per shape. Text always lives on the shape item and
// is centred, and the connector layer reuses `anchorPoint` so lines attach to the correct edge.

// The silhouettes. Coordinates are in a 100×100 box (preserveAspectRatio="none" stretches the path to
// whatever width/height the user resized the shape to), so one definition covers every size.
export const FLOWCHART_SHAPES = {
  rect: { label: 'กระบวนการ (สี่เหลี่ยม)', group: 'basic', path: 'M2 2 H98 V98 H2 Z' },
  rounded: { label: 'จุดเริ่ม/จุดสิ้นสุด (ปลายมนมน)', group: 'basic', path: 'M22 2 H78 A20 20 0 0 1 98 22 V78 A20 20 0 0 1 78 98 H22 A20 20 0 0 1 2 78 V22 A20 20 0 0 1 22 2 Z' },
  // The flowchart "connector" symbol is a plain circle; it is kept as its own id for clarity in the
  // picker even though it shares the circle silhouette.
  connectorCircle: { label: 'จุดเชื่อมต่อ (วงกลม)', group: 'flowchart', path: 'M50 6 A44 44 0 1 1 49.9 6 Z' },
  diamond: { label: 'การตัดสินใจ (ขนมเปียกปูน)', group: 'basic', path: 'M50 2 L98 50 L50 98 L2 50 Z' },
  circle: { label: 'วงกลม', group: 'basic', path: 'M50 2 A48 48 0 1 1 49.9 2 Z' },
  parallelogram: { label: 'ข้อมูลเข้า/ออก', group: 'flowchart', path: 'M18 2 H100 L82 98 H0 Z' },
  document: { label: 'เอกสาร', group: 'flowchart', path: 'M2 2 H98 V74 C98 88 74 84 50 92 C26 100 2 88 2 74 Z' },
  multiDocument: { label: 'เอกสารหลายฉบับ', group: 'flowchart', path: 'M2 12 H82 V78 C82 90 62 88 42 95 C22 102 2 90 2 78 Z M18 2 H98 V68 H90 V20 H18 Z' },
  database: { label: 'ฐานข้อมูล (ทรงกระบอก)', group: 'flowchart', path: 'M2 14 A48 12 0 0 1 98 14 V86 A48 12 0 0 1 2 86 Z M2 14 A48 12 0 0 0 98 14' },
  predefined: { label: 'กระบวนการย่อย', group: 'flowchart', path: 'M2 2 H98 V98 H2 Z M14 2 V98 M86 2 V98' },
  manualInput: { label: 'การป้อนข้อมูลด้วยมือ', group: 'flowchart', path: 'M2 10 H98 V98 H2 Z M2 10 L78 98' },
  preparation: { label: 'การเตรียมการ', group: 'flowchart', path: 'M18 2 H82 L98 50 L82 98 H18 L2 50 Z' },
  offPage: { label: 'ตัวเชื่อมข้ามหน้า', group: 'flowchart', path: 'M2 2 H98 V58 L50 98 L2 58 Z' },
  delay: { label: 'การหน่วงเวลา', group: 'extra', path: 'M2 2 H72 A26 48 0 0 1 72 98 H2 Z' },
  display: { label: 'การแสดงผล', group: 'extra', path: 'M2 2 H98 L82 98 H2 Z' },
  merge: { label: 'การรวมข้อมูล', group: 'extra', path: 'M2 2 L50 50 L98 2 V98 H2 Z' },
  extract: { label: 'การแยกข้อมูล', group: 'extra', path: 'M2 2 H98 V98 L50 50 L2 98 Z' },
  storedData: { label: 'ข้อมูลที่จัดเก็บ', group: 'extra', path: 'M12 2 H98 V98 H12 A10 10 0 0 1 12 78 H20 V22 H12 A10 10 0 0 1 12 2 Z' },
};

// Kept as an explicit list so the picker can render a stable, logical order (basic → flowchart → extra)
// instead of depending on object key order.
export const FLOWCHART_SHAPE_ORDER = [
  'rect', 'rounded', 'diamond', 'circle',
  'parallelogram', 'document', 'multiDocument', 'database',
  'predefined', 'manualInput', 'preparation', 'offPage', 'connectorCircle',
  'delay', 'display', 'merge', 'extract', 'storedData',
];

export const BASIC_SHAPE_IDS = ['rect', 'rounded', 'circle', 'diamond'];

// Category grouping for the draw.io-style shape library picker. This is pure catalog metadata: the
// picker renders one collapsible section per entry, in this order, and every shape appears exactly
// once across the shape categories. Connectors are listed separately by the picker (they are not
// shapes and use their own tool).
export const SHAPE_LIBRARY_CATEGORIES = [
  { id: 'general', label: 'General', shapeIds: ['rect', 'rounded', 'circle', 'diamond'] },
  {
    id: 'flowchart',
    label: 'Flowchart',
    shapeIds: [
      'parallelogram', 'document', 'multiDocument', 'predefined', 'manualInput',
      'preparation', 'offPage', 'connectorCircle', 'merge', 'extract',
    ],
  },
  { id: 'data', label: 'Data', shapeIds: ['database', 'delay', 'display', 'storedData'] },
];

export const CONNECTOR_LIBRARY_LABEL = 'Connectors';

// True when a shape id has real geometry. Unknown ids fall back to the plain rectangle so legacy or
// hand-edited board data still renders something sensible.
export function isFlowchartShape(shapeType) {
  return Object.prototype.hasOwnProperty.call(FLOWCHART_SHAPES, shapeType);
}

export function shapePath(shapeType) {
  return (FLOWCHART_SHAPES[shapeType] || FLOWCHART_SHAPES.rect).path;
}

export function shapeLabel(shapeType) {
  return (FLOWCHART_SHAPES[shapeType] || FLOWCHART_SHAPES.rect).label;
}

// Aspect ratio (width / height) a shape is created with. A diamond or circle reads correctly only when
// it is roughly square; a document or cylinder is naturally wide.
const DEFAULT_ASPECT = {
  diamond: 1, circle: 1, connectorCircle: 1,
  parallelogram: 1.5, database: 0.9, delay: 1.4, offPage: 1.2, preparation: 1.4,
  multiDocument: 1.35, merge: 1.3, extract: 1.3, storedData: 0.85,
};

export function defaultShapeSize(shapeType, baseWidth = 170) {
  const aspect = DEFAULT_ASPECT[shapeType] || 1.45;
  return { width: baseWidth, height: Math.round(baseWidth / aspect) };
}

// ── Connector geometry ───────────────────────────────────────────────────────
// A connector is stored with explicit endpoints. `fromId`/`toId` optionally attach it to shapes; when
// both are present the endpoints are recomputed from the current shape geometry every render, so the
// line follows a shape that is moved or resized.
export const CONNECTOR_KINDS = {
  line: { label: 'เส้นตรง', dashed: false, startArrow: false, endArrow: false },
  arrow: { label: 'ลูกศรตรง', dashed: false, startArrow: false, endArrow: true },
  doubleArrow: { label: 'ลูกศรสองหัว', dashed: false, startArrow: true, endArrow: true },
  elbow: { label: 'ตัวเชื่อมมุมฉาก', dashed: false, startArrow: false, endArrow: false, route: 'elbow' },
  elbowArrow: { label: 'ลูกศรมุมฉาก', dashed: false, startArrow: false, endArrow: true, route: 'elbow' },
  curved: { label: 'เส้นโค้ง', dashed: false, startArrow: false, endArrow: false, route: 'curve' },
  curvedArrow: { label: 'ลูกศรโค้ง', dashed: false, startArrow: false, endArrow: true, route: 'curve' },
  dashed: { label: 'เส้นประ', dashed: true, startArrow: false, endArrow: true },
  dotted: { label: 'เส้นจุด', dashed: true, startArrow: false, endArrow: true, dotted: true },
};

export const CONNECTOR_KIND_ORDER = ['line', 'arrow', 'doubleArrow', 'elbow', 'elbowArrow', 'curved', 'curvedArrow', 'dashed', 'dotted'];

export function resolveConnectorKind(kind) {
  return CONNECTOR_KINDS[kind] || CONNECTOR_KINDS.elbowArrow;
}

// ── Shape boundary geometry ──────────────────────────────────────────────────
// A connector must meet the *visible* silhouette, not the invisible bounding box. Each shape is
// described by a closed outline in the same 0–100 space the SVG path uses. Polygonal shapes are
// intersected analytically; round shapes (circle / ellipse / the round-ended terminator / the
// database cylinder) use the exact ellipse equation so the line meets the curve, not a box.
//
// `outline` is a list of [x, y] vertices in 0–100 space (a polygon). `ellipse` is
// { cx, cy, rx, ry } in 0–100 space for the analytic shapes. A shape may fall back to the box.

const POLY = {
  rect: [[2, 2], [98, 2], [98, 98], [2, 98]],
  diamond: [[50, 2], [98, 50], [50, 98], [2, 50]],
  parallelogram: [[18, 2], [100, 2], [82, 98], [0, 98]],
  document: [[2, 2], [98, 2], [98, 74], [74, 84], [50, 92], [26, 100], [2, 88]],
  multiDocument: [[2, 12], [82, 12], [82, 78], [62, 88], [42, 95], [22, 102], [2, 90]],
  predefined: [[2, 2], [98, 2], [98, 98], [2, 98]],
  manualInput: [[2, 10], [98, 10], [98, 98], [2, 98]],
  preparation: [[18, 2], [82, 2], [98, 50], [82, 98], [18, 98], [2, 50]],
  offPage: [[2, 2], [98, 2], [98, 58], [50, 98], [2, 58]],
  // Delay: rectangle with an elliptical right cap (path arc rx 26, ry 48 centred at x 72). Sampled
  // densely so the polygon intersection follows the curve instead of stopping at the flat x=72 edge.
  delay: [[2, 2], [72, 2], [85, 6], [94, 18], [98, 34], [98, 66], [94, 82], [85, 94], [72, 98], [2, 98]],
  display: [[2, 2], [98, 2], [82, 98], [2, 98]],
  merge: [[2, 2], [50, 50], [98, 2], [98, 98], [2, 98]],
  extract: [[2, 2], [98, 2], [98, 98], [50, 50], [2, 98]],
  storedData: [[12, 2], [98, 2], [98, 98], [12, 98], [12, 78], [20, 78], [20, 22], [12, 22]],
  // Database cylinder: straight vertical sides with elliptical top/bottom caps (path arcs rx 48 ry 12
  // centred at y 14 / 86). Sampled densely so the caps are followed, not squared off.
  database: [[2, 14], [6, 9], [14, 5], [26, 2.5], [38, 2], [50, 2], [62, 2], [74, 2.5], [86, 5], [94, 9], [98, 14], [98, 50], [98, 86], [94, 91], [86, 95], [74, 97.5], [62, 98], [50, 98], [38, 98], [26, 97.5], [14, 95], [6, 91], [2, 86], [2, 50]],
};

// Round silhouettes as ellipses in 0–100 space. The terminator (`rounded`) is a stadium: a rectangle
// with semicircular ends, which is the ellipse-with-clamped-straight-sides special case handled below.
const ELLIPSE = {
  circle: { cx: 50, cy: 50, rx: 48, ry: 48 },
  connectorCircle: { cx: 50, cy: 50, rx: 44, ry: 44 },
};

// The intersection of the ray from the shape centre toward (tx, ty) with the shape's outline, in
// 0–100 space. `dx`/`dy` are the direction components in the item's *pixel* space; because the item
// box may be non-square, the direction is converted to unit space by dividing by the half-extents.
function unitBoundaryPoint(shapeType, dx, dy, halfW, halfH) {
  const ellipse = ELLIPSE[shapeType];
  if (ellipse) {
    // Ray: (cx + t·ux, cy + t·uy) with (ux, uy) the unit-space direction. Solve the ellipse equation
    // for the first positive t. Using the pixel direction scaled into unit space keeps the meeting
    // point correct for non-square items.
    const ux = dx / (halfW || 1);
    const uy = dy / (halfH || 1);
    const ox = 50 - ellipse.cx;
    const oy = 50 - ellipse.cy;
    const a = (ux * ux) / (ellipse.rx * ellipse.rx) + (uy * uy) / (ellipse.ry * ellipse.ry);
    const b = 2 * ((ox * ux) / (ellipse.rx * ellipse.rx) + (oy * uy) / (ellipse.ry * ellipse.ry));
    const c = (ox * ox) / (ellipse.rx * ellipse.rx) + (oy * oy) / (ellipse.ry * ellipse.ry) - 1;
    const disc = b * b - 4 * a * c;
    if (a === 0 || disc < 0) return { x: 50, y: 50 };
    const t = (-b + Math.sqrt(disc)) / (2 * a);
    return { x: ellipse.cx + t * ux, y: ellipse.cy + t * uy };
  }
  if (shapeType === 'rounded') {
    // Stadium: clamp to the straight top/bottom edges when the ray is steep, otherwise meet the end cap.
    const ux = dx / (halfW || 1);
    const uy = dy / (halfH || 1);
    const r = 20; // corner radius in 0–100 space (matches the SVG path)
    const straightHalf = 50 - r - 2; // half-length of the straight run; cap centre at 78 / 22 (path inset 2)
    // Vertical-ish ray: meet the top or bottom straight edge.
    if (Math.abs(uy) >= Math.abs(ux)) {
      const y = uy >= 0 ? 98 : 2;
      const x = 50 + (ux / (uy || 1)) * (y - 50);
      return { x: Math.max(50 - straightHalf, Math.min(50 + straightHalf, x)), y };
    }
    // Horizontal-ish ray: meet the semicircular end cap centred at (50 ± straightHalf, 50).
    const capCx = ux >= 0 ? 78 : 22; // cap centres from the SVG path (H78 / H22)
    const ox = 50 - capCx;
    const a = ux * ux + uy * uy;
    const b = 2 * ox * ux;
    const c = ox * ox - r * r;
    const disc = b * b - 4 * a * c;
    if (a === 0 || disc < 0) return { x: 50, y: 50 };
    // The ray starts at the shape centre (50, 50), so the hit point is 50 + t·u, not capCx + t·u.
    const t = (-b + Math.sqrt(disc)) / (2 * a);
    return { x: 50 + t * ux, y: 50 + t * uy };
  }
  const poly = POLY[shapeType] || POLY.rect;
  // Convert the pixel direction into unit space, then intersect the centre ray with each polygon edge.
  const ux = dx / (halfW || 1);
  const uy = dy / (halfH || 1);
  let best = null;
  for (let i = 0; i < poly.length; i += 1) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const ex = x2 - x1;
    const ey = y2 - y1;
    const denom = ux * ey - uy * ex;
    if (Math.abs(denom) < 1e-9) continue; // parallel
    const t = ((x1 - 50) * ey - (y1 - 50) * ex) / denom; // along the ray
    const u = ((x1 - 50) * uy - (y1 - 50) * ux) / denom; // along the edge
    if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) {
      if (!best || t < best.t) best = { t, x: 50 + t * ux, y: 50 + t * uy };
    }
  }
  return best ? { x: best.x, y: best.y } : { x: 50, y: 50 };
}

// The point on the *visible* border of `shape` in the direction of (tx, ty). Unlike a bounding-box
// intersection this respects circles, diamonds and every other silhouette, so connectors touch the
// outline with no gap. Unknown/legacy shapes fall back to the box.
export function borderPoint(shape, tx, ty) {
  const cx = shape.x + shape.width / 2;
  const cy = shape.y + shape.height / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const halfW = shape.width / 2 || 1;
  const halfH = shape.height / 2 || 1;
  const shapeType = shape.shapeType;
  const hasSilhouette = Boolean(POLY[shapeType]) || Boolean(ELLIPSE[shapeType]) || shapeType === 'rounded';
  if (!shapeType || !hasSilhouette) {
    // Box fallback (also the behaviour for items without a flowchart silhouette).
    const scale = Math.abs(dx) * halfH >= Math.abs(dy) * halfW ? halfW / Math.abs(dx) : halfH / Math.abs(dy);
    return { x: cx + dx * scale, y: cy + dy * scale };
  }
  const unit = unitBoundaryPoint(shapeType, dx, dy, halfW, halfH);
  // Convert the 0–100 unit point back into the item's pixel box.
  return { x: shape.x + (unit.x / 100) * shape.width, y: shape.y + (unit.y / 100) * shape.height };
}

// Route between the visible anchors through the channels outside the connected boxes.
function elbowRoute(source, target) {
  const gap = (start, end, nextStart, nextEnd) => Math.max(nextStart - end, start - nextEnd);
  const xGap = gap(source.x, source.x + source.width, target.x, target.x + target.width);
  const yGap = gap(source.y, source.y + source.height, target.y, target.y + target.height);
  const facing = facingAnchors(source, target);
  if (xGap >= 8 && yGap >= 8) {
    // Both channels are open. Use adjacent anchor sides so a single corner clears both shapes.
    const horizontal = facing.fromSide === 'left' || facing.fromSide === 'right';
    const targetPts = shapeAnchorPoints(target);
    const from = facing.from;
    const to = horizontal
      ? targetPts[target.y > source.y ? 'top' : 'bottom']
      : targetPts[target.x > source.x ? 'left' : 'right'];
    return [from, horizontal ? { x: to.x, y: from.y } : { x: from.x, y: to.y }, to];
  }

  if (xGap <= 0 && yGap <= 0) {
    // Overlapping boxes have no middle channel. Swing outside their shared bounds.
    const horizontal = facing.fromSide === 'left' || facing.fromSide === 'right';
    const axis = horizontal ? 'y' : 'x';
    const cross = horizontal ? 'x' : 'y';
    const size = horizontal ? 'height' : 'width';
    const crossSize = horizontal ? 'width' : 'height';
    const sides = horizontal ? ['top', 'bottom'] : ['left', 'right'];
    const sourcePts = shapeAnchorPoints(source);
    const targetPts = shapeAnchorPoints(target);
    const crossesBox = (point, box, positive) => point[cross] > box[cross]
      && point[cross] < box[cross] + box[crossSize]
      && (positive ? point[axis] < box[axis] + box[size] : point[axis] > box[axis]);
    const positive = crossesBox(sourcePts[sides[0]], target, false)
      || crossesBox(targetPts[sides[0]], source, false);
    const side = sides[Number(positive)];
    const from = sourcePts[side];
    const to = targetPts[side];
    const channel = positive
      ? Math.max(source[axis] + source[size], target[axis] + target[size]) + 18
      : Math.min(source[axis], target[axis]) - 18;
    return [from, { ...from, [axis]: channel }, { ...to, [axis]: channel }, to];
  }
  const horizontal = xGap > 0 && xGap >= yGap;
  const axis = horizontal ? 'x' : 'y';
  const size = horizontal ? 'width' : 'height';
  const forward = source[axis] + source[size] / 2 <= target[axis] + target[size] / 2;
  const from = shapeAnchorPoints(source)[horizontal ? (forward ? 'right' : 'left') : (forward ? 'bottom' : 'top')];
  const to = shapeAnchorPoints(target)[horizontal ? (forward ? 'left' : 'right') : (forward ? 'top' : 'bottom')];
  const first = forward ? source : target;
  const second = forward ? target : source;
  const channel = (first[axis] + first[size] + second[axis]) / 2;
  return [from, { ...from, [axis]: channel }, { ...to, [axis]: channel }, to];
}

function elbowPath(points) {
  const route = [];
  points.forEach((point) => {
    const previous = route[route.length - 1];
    if (previous?.x === point.x && previous.y === point.y) return;
    const earlier = route[route.length - 2];
    if (earlier && ((earlier.x === previous.x && previous.x === point.x && (previous.y - earlier.y) * (point.y - previous.y) > 0)
      || (earlier.y === previous.y && previous.y === point.y && (previous.x - earlier.x) * (point.x - previous.x) > 0))) route.pop();
    route.push(point);
  });
  return route.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
}

// Resolve a connector's endpoints. With both shapes attached the endpoints are the *facing side
// anchors* of each shape (side midpoints or vertices on pointed silhouettes),
// recomputed live so the line follows a shape that moves or resizes. Otherwise the stored explicit
// points are used.
export function connectorPoints(conn, items) {
  const from = items.find((i) => i.id === conn.fromId);
  const to = items.find((i) => i.id === conn.toId);
  if (from && to) {
    if (resolveConnectorKind(conn.kind).route === 'elbow') {
      const route = elbowRoute(from, to);
      const a = route[0];
      const b = route[route.length - 1];
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    }
    const { from: a, to: b } = facingAnchors(from, to);
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }
  return { x1: conn.x1 ?? 0, y1: conn.y1 ?? 0, x2: conn.x2 ?? 0, y2: conn.y2 ?? 0 };
}

// SVG path data for the stored connector kind.
export function connectorPath(conn, items) {
  const kind = resolveConnectorKind(conn.kind);
  if (kind.route === 'elbow') {
    const from = items.find((item) => item.id === conn.fromId);
    const to = items.find((item) => item.id === conn.toId);
    if (from && to) return elbowPath(elbowRoute(from, to));
  }
  const p = connectorPoints(conn, items);
  if (kind.route === 'curve') {
    const mx = (p.x1 + p.x2) / 2;
    const my = (p.y1 + p.y2) / 2;
    const nx = -(p.y2 - p.y1);
    const ny = p.x2 - p.x1;
    const len = Math.hypot(nx, ny) || 1;
    const bow = 0.18;
    const cx = mx + (nx / len) * len * bow;
    const cy = my + (ny / len) * len * bow;
    return `M ${p.x1} ${p.y1} Q ${cx} ${cy} ${p.x2} ${p.y2}`;
  }
  if (kind.route === 'elbow') {
    const middleX = (p.x1 + p.x2) / 2;
    return elbowPath([
      { x: p.x1, y: p.y1 }, { x: middleX, y: p.y1 },
      { x: middleX, y: p.y2 }, { x: p.x2, y: p.y2 },
    ]);
  }
  return `M ${p.x1} ${p.y1} L ${p.x2} ${p.y2}`;
}

// Dash pattern for a connector. Dotted and dashed variants scale with the line width so they stay
// recognisable at every thickness.
export function connectorDash(conn) {
  const kind = resolveConnectorKind(conn.kind);
  if (!kind.dashed) return undefined;
  return kind.dotted ? '1 6' : '8 6';
}

// ── Centered connector anchors ───────────────────────────────────────────────
// A connector attaches to the *midpoint of a shape's side*, not an arbitrary point along an edge and
// never an invisible bounding-box corner. Each shape exposes four anchors — top, right, bottom, left —
// in the same 0–100 unit space as the SVG path. Polygonal silhouettes use the midpoint of the extreme
// edge in each direction; round silhouettes use the exact cardinal points of the curve.
//
// Returns { top, right, bottom, left } as [x, y] unit-space points.
export function shapeAnchors(shapeType) {
  const poly = POLY[shapeType];
  if (poly) {
    // Midpoint of the silhouette's extreme edge in each cardinal direction. For a symmetric shape this
    // is the side midpoint; for an asymmetric one (document, parallelogram) it is the midpoint of the
    // actual slanted edge; for a pointed shape (preparation) it is the point itself.
    return {
      top: extremeEdgeMidpoint(poly, 1, -1),
      right: extremeEdgeMidpoint(poly, 0, 1),
      bottom: extremeEdgeMidpoint(poly, 1, 1),
      left: extremeEdgeMidpoint(poly, 0, -1),
    };
  }
  const ellipse = ELLIPSE[shapeType];
  if (ellipse) {
    return {
      top: [ellipse.cx, ellipse.cy - ellipse.ry],
      right: [ellipse.cx + ellipse.rx, ellipse.cy],
      bottom: [ellipse.cx, ellipse.cy + ellipse.ry],
      left: [ellipse.cx - ellipse.rx, ellipse.cy],
    };
  }
  if (shapeType === 'rounded') {
    // Stadium: top/bottom are the straight-edge midpoints; left/right are the cap extremes.
    return { top: [50, 2], right: [98, 50], bottom: [50, 98], left: [2, 50] };
  }
  // Unknown/legacy → box side midpoints.
  return { top: [50, 0], right: [100, 50], bottom: [50, 100], left: [0, 50] };
}

// Convert a unit-space anchor to the shape's pixel position.
function anchorToPixel(shape, unit) {
  return { x: shape.x + (unit[0] / 100) * shape.width, y: shape.y + (unit[1] / 100) * shape.height };
}

// Midpoint of the silhouette's extreme edge in one cardinal direction. `axis` is 0 for left/right
// (compare x) and 1 for top/bottom (compare y). Every vertex that lies on the extreme (flat edge) is
// averaged, so a rectangle's side yields the true side midpoint; a single pointed vertex (diamond,
// preparation) yields that vertex, which is the correct "midpoint" of a pointed side.
function extremeEdgeMidpoint(poly, axis, dir) {
  let extreme = dir > 0 ? -Infinity : Infinity;
  poly.forEach((p) => { extreme = dir > 0 ? Math.max(extreme, p[axis]) : Math.min(extreme, p[axis]); });
  const onEdge = poly.filter((p) => p[axis] === extreme);
  const other = axis === 0 ? 1 : 0;
  const avg = onEdge.reduce((s, p) => s + p[other], 0) / onEdge.length;
  const point = [0, 0];
  point[axis] = extreme;
  point[other] = avg;
  return point;
}

// Pixel-space anchors keyed by side, derived from the shape's visible silhouette.
export function shapeAnchorPoints(shape) {
  const unit = shapeAnchors(shape.shapeType);
  return {
    top: anchorToPixel(shape, unit.top),
    right: anchorToPixel(shape, unit.right),
    bottom: anchorToPixel(shape, unit.bottom),
    left: anchorToPixel(shape, unit.left),
  };
}

// Choose the source anchor on `from` and the target anchor on `to` that face each other. Facing is
// decided by the dominant axis of the centre-to-centre direction: a mostly-horizontal pair uses the
// right/left anchors, a mostly-vertical pair uses bottom/top. Both endpoints use
// the facing sides or vertices.
export function facingAnchors(from, to) {
  const fc = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const tc = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  const dx = tc.x - fc.x;
  const dy = tc.y - fc.y;
  const fromPts = shapeAnchorPoints(from);
  const toPts = shapeAnchorPoints(to);
  if (Math.abs(dx) >= Math.abs(dy)) {
    // Horizontal pair: source faces the target's side, target faces back.
    return dx >= 0
      ? { from: fromPts.right, to: toPts.left, fromSide: 'right', toSide: 'left' }
      : { from: fromPts.left, to: toPts.right, fromSide: 'left', toSide: 'right' };
  }
  return dy >= 0
    ? { from: fromPts.bottom, to: toPts.top, fromSide: 'bottom', toSide: 'top' }
    : { from: fromPts.top, to: toPts.bottom, fromSide: 'top', toSide: 'bottom' };
}