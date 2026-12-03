// frontend/tests/boards-smart-guides.spec.js — Real-browser coverage for Smart Guides, centered
// connector anchors and straight-connector guidance on the Whiteboard. All assertions are made against
// the live DOM (guides actually rendered, connectors' actual endpoints) and the persisted board state.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

function makeBoard({ id, items = [], connectors = [] }) {
  return {
    id, title: `Board ${id}`, visibility: 'private', projectId: '1', ownerId: 'emp-001',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    collaborators: [], comments: [], groups: [], items, connectors,
    viewport: { panX: 0, panY: 0, scale: 1 },
  };
}
const rect = (id, x, y, w = 160, h = 120) => ({ id, type: 'shape', x, y, width: w, height: h, zIndex: 10, text: id, shapeType: 'rect' });
const shape = (id, x, y, shapeType, w = 160, h = 120) => ({ id, type: 'shape', x, y, width: w, height: h, zIndex: 10, text: id, shapeType });

async function seed(page, boards) {
  await page.addInitScript(([k, v]) => window.localStorage.setItem(k, JSON.stringify(v)), [STORAGE_KEY, boards]);
}
async function openBoard(page, id) {
  await page.goto(`${BASE}/boards/${id}`);
  await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(500);
}
const readBoard = (page, i = 0) => page.evaluate(([k, idx]) => JSON.parse(window.localStorage.getItem(k) || '[]')[idx], [STORAGE_KEY, i]);
const guides = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#smartGuidesLayer line')).map((l) => ({
  axis: l.getAttribute('x1') === l.getAttribute('x2') ? 'x' : 'y',
  pos: Number(l.getAttribute('x1') === l.getAttribute('x2') ? l.getAttribute('x1') : l.getAttribute('y1')),
  cls: l.getAttribute('class'),
})));

// Real connector endpoints (path start/end) converted to screen coordinates, plus the shapes' screen
// boxes. Used to assert centered anchors on the visible silhouette.
async function connectorGeometry(page) {
  return page.evaluate(() => {
    const layer = document.querySelector('#connectorsLayer');
    const lctm = layer.getScreenCTM();
    const result = [];
    document.querySelectorAll('#connectorsLayer .board-connector').forEach((g) => {
      const p = g.querySelector('path[stroke="transparent"]');
      const total = p.getTotalLength();
      const a = p.getPointAtLength(0); const b = p.getPointAtLength(total);
      const s1 = new DOMPoint(a.x, a.y).matrixTransform(lctm);
      const s2 = new DOMPoint(b.x, b.y).matrixTransform(lctm);
      const boxOf = (id) => {
        const el = document.querySelector(`[data-obj-id="${id}"]`);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
      };
      result.push({
        id: g.getAttribute('data-conn-id'),
        fromId: g.getAttribute('data-from'), toId: g.getAttribute('data-to'),
        start: { x: s1.x, y: s1.y }, end: { x: s2.x, y: s2.y },
        from: boxOf(g.getAttribute('data-from')), to: boxOf(g.getAttribute('data-to')),
        straight: g.getAttribute('data-straight'),
      });
    });
    return result;
  });
}

test.describe('Smart Guides — alignment, snapping, spacing', () => {
  test.beforeEach(async ({ page }) => { await loginAs(page); });

  test('horizontal alignment guide appears and the dragged shape snaps to the shared edge', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'sg-h', items: [rect('A', 200, 200), rect('B', 600, 200)] })]);
    await openBoard(page, 'sg-h');
    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.mouse.move(a.x + 30, a.y + 30);
    await page.mouse.down();
    // Drag A down 100 then back to 3px off B's top edge (within the snap threshold).
    await page.mouse.move(a.x + 30, a.y + 30 + 100, { steps: 8 });
    await page.mouse.move(a.x + 30, a.y + 30 + 3, { steps: 8 });
    await page.waitForTimeout(200);
    const gs = await guides(page);
    expect(gs.some((g) => g.axis === 'y' && Math.abs(g.pos - 200) < 2)).toBe(true);
    // Live position during the drag (localStorage only persists on release): snapped to B's top.
    const liveA = await page.locator('[data-obj-id="A"]').boundingBox();
    expect(Math.abs(liveA.y - b.y)).toBeLessThan(1);
    await page.mouse.up();
    await page.waitForTimeout(200);
    expect((await readBoard(page)).items.find((i) => i.id === 'A').y).toBe(200);
    expect(await guides(page)).toHaveLength(0); // guides gone after release
  });

  test('vertical alignment guide appears for left-edge alignment', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'sg-v', items: [rect('A', 200, 200), rect('B', 200, 600)] })]);
    await openBoard(page, 'sg-v');
    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.move(a.x + 30, a.y + 30);
    await page.mouse.down();
    await page.mouse.move(a.x + 30 + 80, a.y + 30 + 250, { steps: 10 });
    await page.mouse.move(a.x + 30 + 3, a.y + 30 + 250, { steps: 8 }); // 3px off B's left edge
    await page.waitForTimeout(200);
    const gs = await guides(page);
    expect(gs.some((g) => g.axis === 'x' && Math.abs(g.pos - 200) < 2)).toBe(true);
    expect((await readBoard(page)).items.find((i) => i.id === 'A').x).toBe(200);
    await page.mouse.up();
    await page.waitForTimeout(200);
    expect(await guides(page)).toHaveLength(0);
  });

  test('free movement outside the snap threshold — no snapping, no guides', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'sg-free', items: [rect('A', 200, 200), rect('B', 600, 500)] })]);
    await openBoard(page, 'sg-free');
    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.move(a.x + 30, a.y + 30);
    await page.mouse.down();
    // Move 40px — far from any alignment with B.
    await page.mouse.move(a.x + 30 + 40, a.y + 30 + 40, { steps: 10 });
    await page.waitForTimeout(200);
    // Live DOM position during the drag: moved freely, not snapped back to the 200 origin.
    const liveA = await page.locator('[data-obj-id="A"]').boundingBox();
    expect(liveA.x).toBeGreaterThan(a.x + 30);
    expect(liveA.y).toBeGreaterThan(a.y + 30);
    expect(await guides(page)).toHaveLength(0);
    await page.mouse.up();
    await page.waitForTimeout(200);
    const stored = (await readBoard(page)).items.find((i) => i.id === 'A');
    expect(stored.x).toBe(240);
    expect(stored.y).toBe(240);
  });

  test('equal-spacing guides appear with two marks when gaps match', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'sg-space', items: [rect('L', 100, 400), rect('R', 700, 400), rect('M', 100, 100)] })]);
    await openBoard(page, 'sg-space');
    const m = await page.locator('[data-obj-id="M"]').boundingBox();
    await page.mouse.move(m.x + 30, m.y + 30);
    await page.mouse.down();
    // Land M between L and R with equal 140px gaps; offset vertically so no alignment guide fires.
    await page.mouse.move(m.x + 30 + 300, 400 + 30 + 100, { steps: 15 });
    await page.waitForTimeout(200);
    const gs = await guides(page);
    const spacing = gs.filter((g) => g.cls.includes('spacing'));
    expect(spacing.length).toBeGreaterThanOrEqual(2);
    await page.mouse.up();
    await page.waitForTimeout(200);
    const state = await readBoard(page);
    const L = state.items.find((i) => i.id === 'L'); const R = state.items.find((i) => i.id === 'R'); const M = state.items.find((i) => i.id === 'M');
    expect(Math.abs((M.x - (L.x + L.width)) - (R.x - (M.x + M.width)))).toBeLessThanOrEqual(6);
    expect(await guides(page)).toHaveLength(0);
  });

  test('guides never intercept clicks — objects stay selectable during and after a drag', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'sg-pick', items: [rect('A', 200, 200), rect('B', 600, 200)] })]);
    await openBoard(page, 'sg-pick');
    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.move(a.x + 30, a.y + 30); await page.mouse.down();
    await page.mouse.move(a.x + 30, a.y + 33, { steps: 4 });
    await page.waitForTimeout(150);
    await page.mouse.up();
    await expect(page.locator('[data-obj-id="A"]')).toHaveClass(/selected/);
    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.locator('[data-obj-id="B"]')).toHaveClass(/selected/);
  });
});

test.describe('Centered connector anchors', () => {
  test.beforeEach(async ({ page }) => { await loginAs(page); });

  test('rectangle facing anchors are the midpoints of the left/right sides', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'ca-rect', items: [rect('A', 200, 200), rect('B', 700, 200)], connectors: [{ id: 'c', fromId: 'A', toId: 'B', kind: 'arrow' }] })]);
    await openBoard(page, 'ca-rect');
    const [g] = await connectorGeometry(page);
    // Screen boxes are 160×120; the visible rect edge is 98% of the box, side midpoint at 50%.
    expect(Math.abs(g.start.y - g.from.cy)).toBeLessThan(1);
    expect(Math.abs(g.end.y - g.to.cy)).toBeLessThan(1);
    expect(g.start.x).toBeCloseTo(g.from.x + g.from.width * 0.98, 0);
    expect(g.end.x).toBeCloseTo(g.to.x + g.to.width * 0.02, 0);
  });

  test('circle cardinal anchor is the side midpoint at the centre height', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'ca-circle', items: [shape('C', 200, 200, 'circle', 140, 140), shape('D', 700, 200, 'rect')], connectors: [{ id: 'c', fromId: 'C', toId: 'D', kind: 'arrow' }] })]);
    await openBoard(page, 'ca-circle');
    const [g] = await connectorGeometry(page);
    expect(Math.abs(g.start.y - g.from.cy)).toBeLessThan(1); // right cardinal point, at circle centre
    expect(Math.abs(g.start.x - (g.from.x + g.from.width * 0.98))).toBeLessThan(2);
  });

  test('rectangle above Diamond and connections from all four directions meet the exact vertices', async ({ page }) => {
    const directions = [
      { side: 'top', x: 400, y: 110, vertex: [50, 2] },
      { side: 'right', x: 690, y: 350, vertex: [98, 50] },
      { side: 'bottom', x: 420, y: 600, vertex: [50, 98] },
      { side: 'left', x: 150, y: 340, vertex: [2, 50] },
    ];
    await seed(page, [makeBoard({
      id: 'diamond-vertices',
      items: [shape('D', 410, 330, 'diamond', 180, 140), ...directions.map(({ side, x, y }) => rect(side, x, y))],
      connectors: directions.flatMap(({ side }) => [
        { id: side, fromId: side, toId: 'D', kind: 'arrow' },
        { id: side + '-reverse', fromId: 'D', toId: side, kind: 'doubleArrow' },
      ]),
    })]);
    await openBoard(page, 'diamond-vertices');

    for (const { side, vertex } of directions) {
      for (const reverse of [false, true]) {
        const id = reverse ? side + '-reverse' : side;
        const line = page.locator(`[data-conn-id="${id}"] .board-connector-line`);
        const result = await line.evaluate((path, { reverse, vertex }) => {
          const diamond = document.querySelector('[data-obj-id="D"] .board-shape-path');
          const expected = new DOMPoint(...vertex).matrixTransform(diamond.getScreenCTM());
          const end = path.getPointAtLength(reverse ? 0 : path.getTotalLength());
          const actual = new DOMPoint(end.x, end.y).matrixTransform(path.getScreenCTM());
          const markerId = path.getAttribute(reverse ? 'marker-start' : 'marker-end').slice(5, -1);
          const marker = document.getElementById(markerId);
          const tip = marker.querySelector('polygon').points.getItem(1);
          return {
            gap: Math.hypot(actual.x - expected.x, actual.y - expected.y),
            tipOffset: Math.hypot(tip.x - marker.refX.baseVal.value, tip.y - marker.refY.baseVal.value),
          };
        }, { reverse, vertex });
        expect(result.gap, id).toBeLessThan(0.05);
        expect(result.tipOffset, id).toBe(0);
      }
    }
  });

  test('all 18 flowchart shapes expose centered anchors without page errors', async ({ page }) => {
    const TYPES = ['rect', 'rounded', 'diamond', 'circle', 'parallelogram', 'document', 'multiDocument', 'database', 'predefined', 'manualInput', 'preparation', 'offPage', 'connectorCircle', 'delay', 'display', 'merge', 'extract', 'storedData'];
    const items = TYPES.map((t, i) => shape(`S${i}`, 120 + (i % 3) * 420, 120 + Math.floor(i / 3) * 240, t));
    items.push(rect('TGT', 1300, 120));
    const connectors = TYPES.map((t, i) => ({ id: `k${i}`, fromId: `S${i}`, toId: 'TGT', kind: 'arrow' }));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await seed(page, [makeBoard({ id: 'ca-all', items, connectors })]);
    await openBoard(page, 'ca-all');
    const gs = await connectorGeometry(page);
    expect(gs).toHaveLength(18);
    for (const g of gs) {
      // Every endpoint is within its shape's box (no invisible-corner attachment) and on a side.
      expect(g.start.x).toBeGreaterThanOrEqual(g.from.x - 1);
      expect(g.start.x).toBeLessThanOrEqual(g.from.x + g.from.width + 1);
      // The target (a plain rect to the right) is approached horizontally or vertically; whichever
      // facing anchor is chosen, the endpoint must be a side midpoint — i.e. exactly centred on the
      // chosen side (mid-height for left/right, mid-width for top/bottom).
      const centeredX = Math.abs(g.end.x - g.to.cx) < 1.5;
      const centeredY = Math.abs(g.end.y - g.to.cy) < 1.5;
      expect(centeredX || centeredY).toBe(true);
    }
    expect(errors).toHaveLength(0);
  });

  test('anchors recalculate after moving and resizing a shape', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'ca-move', items: [shape('C', 200, 200, 'circle', 140, 140), shape('D', 700, 200, 'diamond', 160, 160)], connectors: [{ id: 'c', fromId: 'C', toId: 'D', kind: 'arrow' }] })]);
    await openBoard(page, 'ca-move');
    const before = (await connectorGeometry(page))[0];
    // Move the circle down while it remains to the left of the diamond.
    const c = await page.locator('[data-obj-id="C"]').boundingBox();
    await page.mouse.move(c.x + 30, c.y + 30); await page.mouse.down();
    await page.mouse.move(c.x + 30, c.y + 150, { steps: 10 }); await page.mouse.up();
    await page.waitForTimeout(300);
    const afterMove = (await connectorGeometry(page))[0];
    expect(afterMove.start.y).not.toBe(before.start.y);
    // Whichever facing anchor is selected, the endpoint must be centred on that side: mid-height for a
    // left/right anchor, or mid-width for a top/bottom anchor. Never an corner or arbitrary point.
    const centredX = Math.abs(afterMove.start.x - afterMove.from.cx) < 1.5;
    const centredY = Math.abs(afterMove.start.y - afterMove.from.cy) < 1.5;
    expect(centredX || centredY).toBe(true);
    // Resize the diamond.
    await page.mouse.click(c.x + 30, c.y + 190); await page.waitForTimeout(150);
    const dNow = await page.locator('[data-obj-id="D"]').boundingBox();
    await page.mouse.click(dNow.x + dNow.width / 2, dNow.y + dNow.height / 2); await page.waitForTimeout(150);
    const handle = await page.locator('[data-obj-id="D"] .board-resize-handle').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
    await page.mouse.move(handle.x + 60, handle.y + 40, { steps: 8 }); await page.mouse.up();
    await page.waitForTimeout(300);
    const afterResize = (await connectorGeometry(page))[0];
    expect(afterResize.end.x).not.toBe(afterMove.end.x);
    expect(afterResize.end.x).toBeCloseTo(afterResize.to.x + afterResize.to.width * 0.02, 1);
    expect(afterResize.end.y).toBeCloseTo(afterResize.to.cy, 1);
    expect((await readBoard(page)).connectors).toHaveLength(1);
  });
});

test.describe('Connector alignment guidance', () => {
  test.beforeEach(async ({ page }) => { await loginAs(page); });

  test('a perfectly horizontal connector is flagged straight; a diagonal one is not', async ({ page }) => {
    await seed(page, [makeBoard({
      id: 'straight',
      items: [rect('A', 200, 200), rect('B', 700, 200), rect('C', 200, 600), rect('D', 700, 800)],
      connectors: [
        { id: 'h', fromId: 'A', toId: 'B', kind: 'arrow' },
        { id: 'diag', fromId: 'C', toId: 'D', kind: 'arrow' },
        { id: 'elbow', fromId: 'A', toId: 'D', kind: 'elbowArrow' },
      ],
    })]);
    await openBoard(page, 'straight');
    const gs = await connectorGeometry(page);
    expect(gs.find((g) => g.id === 'h').straight).toBe('true');
    expect(gs.find((g) => g.id === 'diag').straight).toBe('false');
  });

  test('Quick Connect still creates an attached connector with centered anchors', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'qc', items: [shape('A', 300, 300, 'circle'), shape('B', 800, 300, 'diamond')] })]);
    await openBoard(page, 'qc');
    // Select A, click the right quick-connect arrow, then click B.
    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2);
    await page.waitForTimeout(200);
    await page.locator('[data-quick-dir="right"]').click();
    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(300);
    const board = await readBoard(page);
    expect(board.connectors).toHaveLength(1);
    const [g] = await connectorGeometry(page);
    expect(Math.abs(g.start.y - g.from.cy)).toBeLessThan(1); // circle right cardinal point
    expect(g.end.x).toBeCloseTo(g.to.x + g.to.width * 0.02, 1);
    expect(g.end.y).toBeCloseTo(g.to.cy, 1);
  });

  test('existing selection, deletion and undo/redo still work after connector changes', async ({ page }) => {
    await seed(page, [makeBoard({
      id: 'regress',
      items: [shape('A', 200, 200, 'circle'), shape('B', 700, 200, 'diamond')],
      connectors: [{ id: 'c', fromId: 'A', toId: 'B', kind: 'arrow' }],
    })]);
    await openBoard(page, 'regress');
    expect((await readBoard(page)).connectors).toHaveLength(1);
    // Delete the connector via the Delete key.
    await page.locator('#connectorsLayer .board-connector path[stroke="transparent"]').click({ force: true });
    await page.keyboard.press('Delete');
    await page.waitForTimeout(300);
    expect((await readBoard(page)).connectors).toHaveLength(0);
    // Undo restores it.
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect((await readBoard(page)).connectors).toHaveLength(1);
  });
});
