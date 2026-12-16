// frontend/src/components/boards/shapeGeometry.test.js — Unit coverage for flowchart shape + connector geometry.
import {
  BASIC_SHAPE_IDS, CONNECTOR_KINDS, CONNECTOR_LIBRARY_LABEL, FLOWCHART_SHAPES, FLOWCHART_SHAPE_ORDER, SHAPE_LIBRARY_CATEGORIES,
  borderPoint, connectorDash, connectorPath, connectorPoints, defaultShapeSize,
  facingAnchors, isFlowchartShape, resolveConnectorKind, shapeAnchorPoints, shapeAnchors, shapeLabel, shapePath,
} from './shapeGeometry';

test('every advertised flowchart shape has a distinct silhouette', () => {
  const paths = FLOWCHART_SHAPE_ORDER.map((id) => shapePath(id));
  expect(new Set(paths).size).toBe(paths.length);
  FLOWCHART_SHAPE_ORDER.forEach((id) => {
    expect(FLOWCHART_SHAPES[id].path).toMatch(/^M/);
    expect(shapeLabel(id).length).toBeGreaterThan(0);
  });
});

test('basic shapes remain a subset and unknown ids fall back to a rectangle', () => {
  BASIC_SHAPE_IDS.forEach((id) => expect(FLOWCHART_SHAPE_ORDER).toContain(id));
  expect(isFlowchartShape('rect')).toBe(true);
  expect(isFlowchartShape('nope')).toBe(false);
  expect(shapePath('nope')).toBe(shapePath('rect'));
  expect(shapeLabel('nope')).toBe(shapeLabel('rect'));
});

test('the shape library catalog covers every shape exactly once in labelled categories', () => {
  const flat = SHAPE_LIBRARY_CATEGORIES.flatMap((c) => c.shapeIds);
  // No shape is missing, duplicated, or invented by the picker grouping.
  expect(new Set(flat).size).toBe(flat.length);
  expect(flat.sort()).toEqual([...FLOWCHART_SHAPE_ORDER].sort());
  // Four visible category labels, in the required order, ending with Connectors.
  expect(SHAPE_LIBRARY_CATEGORIES.map((c) => c.label)).toEqual(['General', 'Flowchart', 'Data']);
  expect(CONNECTOR_LIBRARY_LABEL).toBe('Connectors');
});

test('default sizes keep round shapes square and wide shapes wide', () => {
  const circle = defaultShapeSize('circle');
  expect(circle.width).toBe(circle.height);
  const doc = defaultShapeSize('document');
  expect(doc.width).toBeGreaterThan(doc.height);
  const diamond = defaultShapeSize('diamond');
  expect(Math.abs(diamond.width - diamond.height)).toBeLessThanOrEqual(2);
});

test('borderPoint lands on the box edge nearest the target', () => {
  const box = { x: 100, y: 100, width: 200, height: 100 };
  const right = borderPoint(box, 1000, 150);
  expect(right.x).toBe(300);
  expect(right.y).toBe(150);
  const top = borderPoint(box, 200, -500);
  expect(top.y).toBe(100);
  expect(top.x).toBe(200);
  // A target at the centre returns the centre (no divide-by-zero).
  expect(borderPoint(box, 200, 150)).toEqual({ x: 200, y: 150 });
});

test('borderPoint meets a circle on its circumference, not its bounding box', () => {
  // Circle inscribed in a 200×200 box: centre (200,200), visible radius 96 (path inset 2/100).
  const circle = { x: 100, y: 100, width: 200, height: 200, shapeType: 'circle' };
  // Straight right: the circle is inset to 98/100 of the box (its stroke edge), so x = 296.
  expect(borderPoint(circle, 1000, 200).x).toBeCloseTo(296, 5);
  // Diagonal: the box corner is ~141 from the centre but the circle is only 96 away. The connector
  // must stop on the circumference, well inside the box corner.
  const diag = borderPoint(circle, 1000, 1000);
  const dist = Math.hypot(diag.x - 200, diag.y - 200);
  expect(dist).toBeCloseTo(96, 5);
  expect(diag.x).toBeLessThan(300); // not the box corner
});

test('borderPoint meets a diamond on its slanted edge, not its bounding box', () => {
  // Diamond with vertices at the box edge midpoints: centre (200,200), half-diagonals 96 (inset 2/100).
  const diamond = { x: 100, y: 100, width: 200, height: 200, shapeType: 'diamond' };
  // Straight right: the diamond's right vertex is inset to 98/100 of the box, so x = 296.
  expect(borderPoint(diamond, 1000, 200).x).toBeCloseTo(296, 5);
  // Diagonal toward the top-right: the box corner (300,100) is NOT on the diamond; the slanted edge
  // from (296,200) to (200,104) is. The meeting point must satisfy |x-200| + |y-200| = 96.
  const diag = borderPoint(diamond, 1000, -1000);
  expect(Math.abs(diag.x - 200) + Math.abs(diag.y - 200)).toBeCloseTo(96, 5);
  // And it must be strictly inside the box (no corner gap).
  expect(diag.x).toBeLessThan(300);
  expect(diag.y).toBeGreaterThan(100);
});

test('ellipse and round silhouettes attach to the curve', () => {
  // Database cylinder: straight vertical sides at x 2 / 98, so a horizontal ray meets x = 296.
  const db = { x: 100, y: 100, width: 200, height: 200, shapeType: 'database' };
  const right = borderPoint(db, 1000, 200);
  expect(right.x).toBeCloseTo(296, 5);
  // Rounded terminator: straight right meets the semicircular cap.
  const term = { x: 100, y: 100, width: 200, height: 200, shapeType: 'rounded' };
  const tr = borderPoint(term, 1000, 200);
  expect(tr.x).toBeCloseTo(296, 5); // cap centre 78 + radius 20 = 98% of the box
  expect(tr.y).toBeCloseTo(200, 5);
});

test('attached connectors follow the shapes they connect', () => {
  const items = [
    { id: 'a', x: 0, y: 0, width: 100, height: 100 },
    { id: 'b', x: 400, y: 0, width: 100, height: 100 },
  ];
  const conn = { id: 'c', kind: 'arrow', fromId: 'a', toId: 'b' };
  const before = connectorPoints(conn, items);
  expect(before.x1).toBe(100);
  expect(before.x2).toBe(400);

  // Moving the target shape moves the endpoint with it.
  items[1].x = 600;
  const after = connectorPoints(conn, items);
  expect(after.x2).toBe(600);

  // Resizing the source shape moves its own endpoint too.
  items[0].width = 160;
  expect(connectorPoints(conn, items).x1).toBe(160);
});

test('a connector with no attached shapes uses its explicit endpoints', () => {
  const conn = { id: 'c', kind: 'line', x1: 10, y1: 20, x2: 30, y2: 40 };
  expect(connectorPoints(conn, [])).toEqual({ x1: 10, y1: 20, x2: 30, y2: 40 });
});

test('connector kinds render the right route and arrowheads', () => {
  const items = [{ id: 'a', x: 0, y: 0, width: 100, height: 100 }, { id: 'b', x: 300, y: 200, width: 100, height: 100 }];
  const base = { fromId: 'a', toId: 'b' };
  expect(connectorPath({ ...base, kind: 'line' }, items)).toContain('L');
  expect(connectorPath({ ...base, kind: 'line' }, items)).not.toContain('Q');
  expect(connectorPath({ ...base, kind: 'curved' }, items)).toContain('Q');
  // An elbow between separated shapes has at least one corner.
  expect((connectorPath({ ...base, kind: 'elbow' }, items).match(/L/g) || []).length).toBeGreaterThan(1);
  expect(resolveConnectorKind('arrow').endArrow).toBe(true);
  expect(resolveConnectorKind('doubleArrow').startArrow).toBe(true);
  expect(resolveConnectorKind('line').endArrow).toBe(false);
  expect(resolveConnectorKind('unknown')).toBe(resolveConnectorKind('elbowArrow'));
});

test('dashed and dotted connectors get dash patterns, solid ones do not', () => {
  expect(connectorDash({ kind: 'line' })).toBeUndefined();
  expect(connectorDash({ kind: 'dashed' })).toBe('8 6');
  expect(connectorDash({ kind: 'dotted' })).toBe('1 6');
  expect(CONNECTOR_KINDS.dotted.dotted).toBe(true);
});

test('every shape exposes four centred side anchors', () => {
  FLOWCHART_SHAPE_ORDER.forEach((id) => {
    const a = shapeAnchors(id);
    ['top', 'right', 'bottom', 'left'].forEach((side) => {
      expect(Array.isArray(a[side])).toBe(true);
      expect(a[side]).toHaveLength(2);
      // Anchors stay within a small margin of the 0–100 silhouette box (document/multiDocument dip a
      // hair below 100 for their wavy bottom edge, which is intended).
      expect(a[side][0]).toBeGreaterThanOrEqual(-1);
      expect(a[side][0]).toBeLessThanOrEqual(101);
      expect(a[side][1]).toBeGreaterThanOrEqual(-1);
      expect(a[side][1]).toBeLessThanOrEqual(103);
    });
  });
});

test('rectangle anchors are the midpoints of its four sides', () => {
  const a = shapeAnchors('rect');
  expect(a.top).toEqual([50, 2]);
  expect(a.right).toEqual([98, 50]);
  expect(a.bottom).toEqual([50, 98]);
  expect(a.left).toEqual([2, 50]);
});

test('circle anchors are the four cardinal points of the curve', () => {
  const a = shapeAnchors('circle');
  expect(a.top[0]).toBeCloseTo(50, 5);
  expect(a.top[1]).toBeCloseTo(2, 5); // cy 50 - ry 48
  expect(a.right[0]).toBeCloseTo(98, 5);
  expect(a.right[1]).toBeCloseTo(50, 5);
});

test('diamond anchors are the four silhouette vertices', () => {
  expect(shapeAnchors('diamond')).toEqual({
    top: [50, 2], right: [98, 50], bottom: [50, 98], left: [2, 50],
  });
});

test('anchors convert to pixel space and never land on a bounding-box corner', () => {
  const rect = { x: 100, y: 100, width: 200, height: 100, shapeType: 'rect' };
  const pts = shapeAnchorPoints(rect);
  expect(pts.right).toEqual({ x: 296, y: 150 }); // 98% width, mid height
  expect(pts.top).toEqual({ x: 200, y: 102 });
  // A bounding-box corner would be (300,100)/(100,100)…; none of the anchors is a corner.
  const corners = [[100, 100], [300, 100], [100, 200], [300, 200]];
  Object.values(pts).forEach((p) => {
    corners.forEach(([cx, cy]) => {
      expect(Math.hypot(p.x - cx, p.y - cy)).toBeGreaterThan(1);
    });
  });
});

test('facingAnchors prefers facing sides for horizontal and vertical pairs', () => {
  const a = { id: 'a', x: 0, y: 0, width: 100, height: 100, shapeType: 'rect' };
  const right = { id: 'b', x: 400, y: 0, width: 100, height: 100, shapeType: 'rect' };
  const h = facingAnchors(a, right);
  expect(h.fromSide).toBe('right');
  expect(h.toSide).toBe('left');
  expect(h.from).toEqual({ x: 98, y: 50 });
  expect(h.to).toEqual({ x: 402, y: 50 });

  const below = { id: 'c', x: 0, y: 400, width: 100, height: 100, shapeType: 'rect' };
  const v = facingAnchors(a, below);
  expect(v.fromSide).toBe('bottom');
  expect(v.toSide).toBe('top');
});

test('centred anchors replace the ray-based endpoints for attached connectors', () => {
  const items = [
    { id: 'a', x: 0, y: 0, width: 100, height: 100, shapeType: 'circle' },
    { id: 'b', x: 400, y: 0, width: 100, height: 100, shapeType: 'circle' },
  ];
  const p = connectorPoints({ id: 'c', kind: 'arrow', fromId: 'a', toId: 'b' }, items);
  // Horizontal pair → source right anchor, target left anchor, both centred vertically.
  expect(p.x1).toBeCloseTo(98, 5);
  expect(p.y1).toBeCloseTo(50, 5);
  expect(p.x2).toBeCloseTo(402, 5);
  expect(p.y2).toBeCloseTo(50, 5);
});
test.each([
  [400, 250, 'M 98 50 L 450 50 L 450 252'],
  [-400, 250, 'M 2 50 L -350 50 L -350 252'],
  [250, -400, 'M 50 2 L 50 -350 L 252 -350'],
  [-250, -400, 'M 50 2 L 50 -350 L -152 -350'],
])('elbow routes around diagonally separated shapes at (%i, %i)', (x, y, expected) => {
  const source = { id: 'a', x: 0, y: 0, width: 100, height: 100, shapeType: 'rect' };
  const target = { ...source, id: 'b', x, y, shapeType: 'diamond' };
  const conn = { kind: 'elbowArrow', fromId: 'a', toId: 'b' };
  expect(connectorPath(conn, [source, target])).toBe(expected);
  expect(connectorPath({ ...conn, kind: 'line' }, [source, target])).toMatch(/^M [^L]+ L [^L]+$/);
});

test('elbow uses an open channel between horizontally or vertically separated boxes', () => {
  const source = { id: 'a', x: 0, y: 0, width: 100, height: 100, shapeType: 'rect' };
  const target = { ...source, id: 'b', x: 120, y: 70 };
  const conn = { kind: 'elbow', fromId: 'a', toId: 'b' };
  expect(connectorPath(conn, [source, target])).toBe('M 98 50 L 110 50 L 110 120 L 122 120');
  Object.assign(target, { x: 70, y: 120 });
  expect(connectorPath(conn, [source, target])).toBe('M 50 98 L 50 110 L 120 110 L 120 122');
  Object.assign(target, { x: 0, y: 120 });
  expect(connectorPath(conn, [source, target])).toBe('M 50 98 L 50 122');
});

test('overlapping boxes use the outside channel clear of their interiors when available', () => {
  const a = { id: 'a', x: 0, y: 0, width: 200, height: 100, shapeType: 'rect' };
  const b = { ...a, id: 'b', x: 140, y: 50, width: 80 };
  expect(connectorPath({ kind: 'elbow', fromId: 'a', toId: 'b' }, [a, b]))
    .toBe('M 100 98 L 100 168 L 180 168 L 180 148');
});
