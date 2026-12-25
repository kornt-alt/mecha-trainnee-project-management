// frontend/tests/boards-flowchart.spec.js — Real-browser coverage for the flowchart feature pass.
//
// Everything here drives the actual application with real mouse and keyboard input and then asserts
// either the stored board state or the geometry the browser actually computed. The specific failures
// this suite locks down:
//   · Ctrl+Z still not working for some actions (shape text edits were never recorded at all)
//   · The Select tool showing a hand cursor instead of the normal arrow
//   · The shape picker being limited to four rectangles
//   · Connectors having no kinds, arrowheads, or attachment to their shapes
//   · No Quick Connect arrows around a selected shape
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

function makeBoard({ id, title = 'Board', ownerId = 'emp-001', items = [], groups = [], connectors = [] }) {
  return {
    id,
    title,
    visibility: 'private',
    projectId: '1',
    ownerId,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    collaborators: [],
    comments: [],
    groups,
    items,
    connectors,
    viewport: { panX: 0, panY: 0, scale: 1 },
  };
}

const shape = (id, x, y, shapeType = 'rect') => ({
  id, type: 'shape', x, y, width: 170, height: 118, zIndex: 10, text: id, shapeType,
});
const sticky = (id, x, y) => ({ id, type: 'sticky', x, y, width: 200, height: 175, zIndex: 10, text: id, color: 'yellow' });

async function seedBoards(page, boards) {
  await page.addInitScript(([key, payload]) => {
    window.localStorage.setItem(key, JSON.stringify(payload));
  }, [STORAGE_KEY, boards]);
}

const readBoard = (page, index = 0) => page.evaluate(([key, i]) => {
  const all = JSON.parse(window.localStorage.getItem(key) || '[]');
  return all[i];
}, [STORAGE_KEY, index]);

async function openBoard(page, id) {
  await page.goto(`${BASE}/boards/${id}`);
  await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(500);
}

const cursorOf = (page, selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  return el ? getComputedStyle(el).cursor : 'missing';
}, selector);

async function openShapePicker(page) {
  await page.getByTitle('รูปทรงและลูกศรเชื่อม').first().click();
  await page.waitForTimeout(300);
}

// ── 1. Cursor ────────────────────────────────────────────────────────────────
test.describe('Cursor — arrow for select, hand only for pan / Space', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('Select shows the normal arrow; Space swaps to open hand, then grabbing, then back', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'cur-arrow' })]);
    await openBoard(page, 'cur-arrow');

    const selectCursor = await cursorOf(page, '.board-viewport');
    // A conventional arrow pointer: the browser's own default, no custom pointing-hand asset.
    expect(selectCursor).not.toContain('url(');
    expect(selectCursor).not.toContain('grab');
    expect(['default', 'auto']).toContain(selectCursor);

    // Space held, not dragging: the open-hand asset.
    await page.keyboard.down(' ');
    await page.waitForTimeout(200);
    const openCursor = await cursorOf(page, '.board-viewport');
    expect(openCursor).toContain('url(');
    expect(openCursor).toContain('svg+xml');
    expect(openCursor).not.toBe(selectCursor);

    // Dragging: a different (closed-fist) asset.
    await page.mouse.move(900, 600);
    await page.mouse.down();
    await page.mouse.move(820, 520, { steps: 6 });
    await page.waitForTimeout(200);
    const grabbingCursor = await cursorOf(page, '.board-viewport');
    expect(grabbingCursor).toContain('url(');
    expect(grabbingCursor).not.toBe(openCursor);

    // Releasing the mouse while Space is still held returns to the open hand.
    await page.mouse.up();
    await page.waitForTimeout(200);
    expect(await cursorOf(page, '.board-viewport')).toBe(openCursor);

    // Releasing Space restores the previous tool and its arrow cursor.
    await page.keyboard.up(' ');
    await page.waitForTimeout(250);
    expect(await cursorOf(page, '.board-viewport')).toBe(selectCursor);
    await expect(page.getByTitle('เลือกและย้าย (V)').first()).toHaveClass(/board-dock-btn-active/);
  });

  test('the Hand tool uses the hand asset while Select never does', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'cur-hand' })]);
    await openBoard(page, 'cur-hand');

    const selectCursor = await cursorOf(page, '.board-viewport');
    await page.keyboard.press('h');
    await page.waitForTimeout(250);
    const handCursor = await cursorOf(page, '.board-viewport');
    expect(handCursor).toContain('url(');
    expect(handCursor).not.toBe(selectCursor);

    await page.keyboard.press('v');
    await page.waitForTimeout(250);
    expect(await cursorOf(page, '.board-viewport')).toBe(selectCursor);
  });
});

// ── 2. Undo ──────────────────────────────────────────────────────────────────
test.describe('Undo — every reported action, keyboard and button, same result', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('creating a shape then Ctrl+Z removes it', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-shape' })]);
    await openBoard(page, 'u-shape');

    await openShapePicker(page);
    await page.getByTestId('shape-document').click();
    await page.waitForTimeout(400);
    expect(await page.locator('.board-shape-body').count()).toBe(1);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect(await page.locator('.board-shape-body').count()).toBe(0);
    expect((await readBoard(page)).items).toHaveLength(0);
  });

  test('drawing a stroke then Ctrl+Z removes it', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-stroke' })]);
    await openBoard(page, 'u-stroke');

    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(250);
    await page.mouse.move(600, 400);
    await page.mouse.down();
    await page.mouse.move(760, 460, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect(await page.locator('.board-drawing').count()).toBe(1);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect(await page.locator('.board-drawing').count()).toBe(0);
  });

  test('moving a shape then Ctrl+Z restores its position', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-move2', items: [shape('A', 300, 250)] })]);
    await openBoard(page, 'u-move2');

    const box = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.move(box.x + 40, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + 170, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect((await readBoard(page)).items[0].y).not.toBe(250);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect((await readBoard(page)).items[0].y).toBe(250);
  });

  test('resizing a shape then Ctrl+Z restores its size', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-resize2', items: [shape('A', 300, 250)] })]);
    await openBoard(page, 'u-resize2');

    await page.mouse.click(340, 290);
    await page.waitForTimeout(250);
    const handle = await page.locator('[data-obj-id="A"] .board-resize-handle').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 90, handle.y + 70, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect((await readBoard(page)).items[0].width).toBeGreaterThan(170);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect((await readBoard(page)).items[0].width).toBe(170);
    expect((await readBoard(page)).items[0].height).toBe(118);
  });

  test('editing shape text then Ctrl+Z restores the previous text', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-text', items: [shape('A', 300, 250)] })]);
    await openBoard(page, 'u-text');

    const node = page.locator('[data-obj-id="A"]');
    const box = await node.boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);
    await expect(node.locator('input')).toHaveCount(1);
    await node.locator('input').fill('แก้ไขแล้ว');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    expect((await readBoard(page)).items[0].text).toBe('แก้ไขแล้ว');
    await expect(node.locator('.board-shape-label')).toHaveText('แก้ไขแล้ว');

    // Click empty canvas so focus is not inside the editor, then undo with real keyboard input.
    await page.mouse.click(1050, 150);
    await page.waitForTimeout(250);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(500);
    expect((await readBoard(page)).items[0].text).toBe('A');
    await expect(page.locator('[data-obj-id="A"] .board-shape-label')).toHaveText('A');
  });

  test('creating a connector then Ctrl+Z removes it', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-conn', items: [shape('A', 300, 250), shape('B', 700, 250)] })]);
    await openBoard(page, 'u-conn');

    await page.mouse.click(340, 290);
    await page.waitForTimeout(250);
    const down = await page.locator('[data-quick-dir="down"]').boundingBox();
    await page.mouse.click(down.x + down.width / 2, down.y + down.height / 2);
    await page.waitForTimeout(250);
    await page.mouse.click(740, 300);
    await page.waitForTimeout(500);
    expect((await readBoard(page)).connectors).toHaveLength(1);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(500);
    expect((await readBoard(page)).connectors).toHaveLength(0);
    expect(await page.locator('.board-connector').count()).toBe(0);
  });

  test('several consecutive Ctrl+Z presses undo one action each, and redo restores them', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-stack', items: [shape('A', 300, 250)] })]);
    await openBoard(page, 'u-stack');

    // Three moves, each recorded separately.
    for (const dy of [110, 220, 330]) {
      const box = await page.locator('[data-obj-id="A"]').boundingBox();
      await page.mouse.move(box.x + 40, box.y + 40);
      await page.mouse.down();
      await page.mouse.move(box.x + 40, box.y + dy, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(400);
    }
    const afterMoves = (await readBoard(page)).items[0].y;
    expect(afterMoves).toBeGreaterThan(250);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    const undo1 = (await readBoard(page)).items[0].y;
    expect(undo1).toBeLessThan(afterMoves);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    const undo2 = (await readBoard(page)).items[0].y;
    expect(undo2).toBeLessThan(undo1);

    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(400);
    expect((await readBoard(page)).items[0].y).toBe(undo1);
    await page.keyboard.press('Control+y');
    await page.waitForTimeout(400);
    expect((await readBoard(page)).items[0].y).toBe(afterMoves);
  });

  test('the Undo button and Ctrl+Z produce the same result', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-parity' })]);
    await openBoard(page, 'u-parity');

    await openShapePicker(page);
    await page.getByTestId('shape-diamond').click();
    await page.waitForTimeout(400);
    expect(await page.locator('.board-shape-body').count()).toBe(1);

    // Draw a second action, then undo with the button: exactly one action is reversed.
    await page.keyboard.press('s');
    await page.waitForTimeout(400);
    expect(await page.locator('.board-sticky').count()).toBe(1);
    await page.getByTestId('board-undo').click();
    await page.waitForTimeout(400);
    expect(await page.locator('.board-sticky').count()).toBe(0);
    expect(await page.locator('.board-shape-body').count()).toBe(1);

    // …and the keyboard does the same for the remaining action.
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect(await page.locator('.board-shape-body').count()).toBe(0);
    await expect(page.getByTestId('board-undo')).toBeDisabled();
  });

  test('Ctrl+Z is scoped to the board and inert while typing', async ({ page }) => {
    await seedBoards(page, [
      makeBoard({ id: 'u-scope-a', items: [shape('A', 300, 250)] }),
      makeBoard({ id: 'u-scope-b', title: 'Other', items: [shape('B', 300, 250), sticky('S', 700, 250)] }),
    ]);
    await openBoard(page, 'u-scope-a');
    await page.keyboard.press('s');
    await page.waitForTimeout(400);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);

    await openBoard(page, 'u-scope-b');
    await expect(page.getByTestId('board-undo')).toBeDisabled();
    const before = (await readBoard(page, 1)).items.length;
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect((await readBoard(page, 1)).items.length).toBe(before);

    // Typing in a sticky editor keeps the canvas undo out of the way.
    await page.locator('.board-sticky-textarea').first().click();
    await page.keyboard.type('xyz');
    await page.waitForTimeout(500);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect((await readBoard(page, 1)).items.length).toBe(before);
    await expect(page.locator('.board-sticky-textarea').first()).toBeFocused();
  });
});

// ── 3. Flowchart shapes ─────────────────────────────────────────────────────
const CORE_SHAPES = [
  'rect', 'rounded', 'diamond', 'circle',
  'parallelogram', 'document', 'multiDocument', 'database',
  'predefined', 'manualInput', 'preparation', 'connectorCircle', 'offPage',
];
const EXTRA_SHAPES = ['delay', 'display', 'merge', 'extract', 'storedData'];

test.describe('Flowchart shapes — real silhouettes, all selectable/movable/resizable/editable', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('the picker offers every core and extra shape with accessible names', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'fc-picker' })]);
    await openBoard(page, 'fc-picker');
    await openShapePicker(page);

    expect(await page.locator('.board-shape-btn').count()).toBe(CORE_SHAPES.length + EXTRA_SHAPES.length);
    for (const id of [...CORE_SHAPES, ...EXTRA_SHAPES]) {
      const btn = page.getByTestId(`shape-${id}`);
      await expect(btn).toHaveCount(1);
      expect((await btn.getAttribute('title')).length).toBeGreaterThan(0);
      expect((await btn.getAttribute('aria-label')).length).toBeGreaterThan(0);
    }
    // Flowchart options are grouped under their own headings, not one undifferentiated list. The
    // draw.io-style library uses four labelled, collapsible categories: General, Flowchart, Data and
    // Connectors.
    await expect(page.locator('.board-shape-section-label')).toHaveCount(4);
    for (const label of ['General', 'Flowchart', 'Data', 'Connectors']) {
      await expect(page.locator('.board-library-section-label', { hasText: label })).toHaveCount(1);
    }
  });

  test('every shape renders its own distinct silhouette and can be edited', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'fc-geometry' })]);
    await openBoard(page, 'fc-geometry');

    const paths = new Set();
    // Create each shape through the real picker.
    for (const id of [...CORE_SHAPES, ...EXTRA_SHAPES]) {
      await openShapePicker(page);
      await page.getByTestId(`shape-${id}`).click();
      await page.waitForTimeout(250);
      const node = page.locator(`.board-shape-body[data-shape-type="${id}"]`);
      await expect(node).toHaveCount(1);
      // Real SVG geometry, and a visible outline computed by the browser.
      const d = await node.locator('svg.board-shape-svg path').getAttribute('d');
      expect(d.startsWith('M')).toBe(true);
      paths.add(d);
      const stroke = await node.locator('svg.board-shape-svg path').evaluate((el) => getComputedStyle(el).stroke);
      expect(stroke).not.toBe('none');
      // Centred label, no editor until double-click.
      await expect(node.locator('.board-shape-label')).toHaveCount(1);
      expect(await node.evaluate((el) => getComputedStyle(el).alignItems)).toBe('center');
      expect(await node.locator('input').count()).toBe(0);
    }
    // Every silhouette is genuinely different geometry.
    expect(paths.size).toBe(CORE_SHAPES.length + EXTRA_SHAPES.length);
  });

  test('storedData shape can be moved and resized', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'fc-resize', items: [shape('storedData', 360, 260, 'storedData')] })]);
    await openBoard(page, 'fc-resize');
    const node = page.locator('.board-shape-body[data-shape-type="storedData"]');
    const before = (await readBoard(page)).items.find((i) => i.shapeType === 'storedData');
    const box = await node.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + 80, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await readBoard(page)).items.find((i) => i.shapeType === 'storedData')?.x).toBeGreaterThan(before.x);
    const movedItem = (await readBoard(page)).items.find((i) => i.shapeType === 'storedData');

    const handle = await node.locator('.board-resize-handle').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 60, handle.y + 40, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await readBoard(page)).items.find((i) => i.shapeType === 'storedData')?.width).toBeGreaterThan(movedItem.width);
    await expect(node.locator('.board-shape-label')).toHaveCount(1);
    await expect(node.locator('input')).toHaveCount(0);
  });

  test('shape label editing persists independently of the all-shapes geometry scenario', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'fc-edit', items: [shape('stored', 360, 260, 'storedData')] })]);
    await openBoard(page, 'fc-edit');
    const node = page.locator('.board-shape-body[data-shape-type="storedData"]');
    await expect(node).toBeVisible();
    const box = await node.boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const editor = node.locator('input');
    await expect(editor).toBeVisible();
    await editor.fill('ข้อมูล');
    await page.keyboard.press('Enter');
    await expect(node.locator('.board-shape-label')).toHaveText('ข้อมูล');
    await expect.poll(async () => (await readBoard(page)).items.find((i) => i.id === 'stored')?.text).toBe('ข้อมูล');
    expect((await readBoard(page)).items.filter((i) => i.type === 'text')).toHaveLength(0);
  });

});

// ── 4. Connector kinds ─────────────────────────────────────────────────────
test.describe('Connectors — kinds, arrowheads, attachment, selection, delete, undo', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('the picker offers all nine line and arrow tools', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'c-picker' })]);
    await openBoard(page, 'c-picker');
    await openShapePicker(page);
    const kinds = ['line', 'arrow', 'doubleArrow', 'elbow', 'elbowArrow', 'curved', 'curvedArrow', 'dashed', 'dotted'];
    expect(await page.locator('.board-connector-btn').count()).toBe(kinds.length);
    for (const k of kinds) await expect(page.getByTestId(`connector-${k}`)).toHaveCount(1);
  });

  test('all nine connector kinds create rendered connectors attached to their endpoint shapes', async ({ page }) => {
    const kinds = ['line', 'arrow', 'doubleArrow', 'elbow', 'elbowArrow', 'curved', 'curvedArrow', 'dashed', 'dotted'];
    const items = [
      shape('A', 150, 80), shape('B', 450, 80), shape('C', 750, 80),
      shape('D', 150, 280), shape('E', 450, 280), shape('F', 750, 280),
      shape('G', 150, 480), shape('H', 450, 480), shape('I', 750, 480),
    ];
    const pairs = [['A','B'], ['B','C'], ['D','E'], ['E','F'], ['G','H'], ['H','I'], ['A','D'], ['B','E'], ['C','F']];
    await seedBoards(page, [makeBoard({ id: 'c-all-kinds', items })]);
    await openBoard(page, 'c-all-kinds');

    const endpointGaps = async () => page.evaluate(() => {
      const layer = document.querySelector('#connectorsLayer');
      const layerCtm = layer.getScreenCTM();
      const distance = (selector, screenPoint) => {
        const path = document.querySelector(selector);
        const ctm = path.getScreenCTM();
        const point = new DOMPoint(screenPoint.x, screenPoint.y).matrixTransform(ctm.inverse());
        let min = Infinity;
        for (let step = 0; step <= 400; step += 1) {
          const candidate = path.getPointAtLength(path.getTotalLength() * step / 400);
          min = Math.min(min, Math.hypot(candidate.x - point.x, candidate.y - point.y));
        }
        return min * Math.hypot(ctm.a, ctm.b);
      };
      return Array.from(layer.querySelectorAll('.board-connector')).map((group) => {
        const hitPath = group.querySelector('path[stroke="transparent"]');
        const start = hitPath.getPointAtLength(0);
        const end = hitPath.getPointAtLength(hitPath.getTotalLength());
        const screenStart = new DOMPoint(start.x, start.y).matrixTransform(layerCtm);
        const screenEnd = new DOMPoint(end.x, end.y).matrixTransform(layerCtm);
        return {
          kind: group.getAttribute('data-conn-kind'),
          start: distance(`[data-obj-id="${group.getAttribute('data-from')}"] .board-shape-path`, screenStart),
          end: distance(`[data-obj-id="${group.getAttribute('data-to')}"] .board-shape-path`, screenEnd),
        };
      });
    });

    for (let i = 0; i < kinds.length; i += 1) {
      const [from, to] = pairs[i];
      await openShapePicker(page);
      await page.getByTestId(`connector-${kinds[i]}`).click();
      await expect(page.locator('.board-connector-banner')).toBeVisible();
      const fb = await page.locator(`[data-obj-id="${from}"]`).boundingBox();
      await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2);
      const tb = await page.locator(`[data-obj-id="${to}"]`).boundingBox();
      await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
      await expect(page.locator(`[data-conn-kind="${kinds[i]}"]`)).toHaveCount(1);
      await expect(page.locator('.board-connector-banner')).toHaveCount(0);
      const saved = (await readBoard(page)).connectors.find((c) => c.kind === kinds[i]);
      expect(saved).toMatchObject({ kind: kinds[i], fromId: from, toId: to });
      const endpoints = (await endpointGaps()).find((entry) => entry.kind === kinds[i]);
      expect(endpoints.start).toBeLessThan(1.5);
      expect(endpoints.end).toBeLessThan(1.5);
      const line = page.locator(`[data-conn-kind="${kinds[i]}"] .board-connector-line`);
      const originalPath = await line.getAttribute('d');
      expect(originalPath).toMatch(/^M /);

      // Move its source and prove the rendered path updates while the persisted edge remains attached.
      const source = page.locator(`[data-obj-id="${from}"]`);
      const box = await source.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 25, box.y + box.height / 2 + 20, { steps: 3 });
      await page.mouse.up();
      await expect.poll(() => line.getAttribute('d')).not.toBe(originalPath);
      expect((await readBoard(page)).connectors.find((c) => c.kind === kinds[i])).toMatchObject({ fromId: from, toId: to });
      const movedEndpoints = (await endpointGaps()).find((entry) => entry.kind === kinds[i]);
      expect(movedEndpoints.start).toBeLessThan(1.5);
      expect(movedEndpoints.end).toBeLessThan(1.5);
    }
    expect(await page.locator('#connectorsLayer .board-connector').count()).toBe(9);
  });

  for (const kind of ['elbowArrow', 'elbow']) {
    test(`picker ${kind} overrides a straight connection through Quick Connect`, async ({ page }) => {
      const board = makeBoard({
        id: 'elbow-over-straight',
        items: [shape('A', 300, 200), shape('D', 700, 390, 'diamond')],
      });
      await page.addInitScript(([key, initial]) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([initial]));
      }, [STORAGE_KEY, board]);
      await openBoard(page, board.id);
      const source = page.locator('[data-obj-id="A"]');
      const diamond = page.locator('[data-obj-id="D"]');
      const path = page.locator('.board-connector-line');

      await openShapePicker(page);
      await page.getByTestId('connector-arrow').click();
      await source.click();
      await diamond.click();
      await expect(path).toHaveAttribute('d', 'M 466.6 259 L 703.4 449');

      // The selected source still exposes Quick Connect when the picker arms Elbow.
      await source.click();
      await openShapePicker(page);
      await page.getByTestId(`connector-${kind}`).click();
      await source.locator('[data-quick-dir="right"]').click();
      await diamond.click();

      const expected = 'M 466.6 259 L 785 259 L 785 392.36';
      await expect(path).toHaveAttribute('d', expected);
      const stored = (await readBoard(page)).connectors;
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ kind, fromId: 'A', toId: 'D' });
      if (kind === 'elbowArrow') {
        await expect(path).toHaveAttribute('marker-end', /conn-arrow-diamond/);
        await expect(page.locator('#conn-arrow-diamond')).toHaveAttribute('orient', 'auto');
      } else {
        expect(await path.getAttribute('marker-end')).toBeNull();
      }
      await page.reload();
      await expect(path).toHaveAttribute('d', expected);
    });
  }

  test('an elbow arrow from the picker follows a Diamond and survives reload', async ({ page }) => {
    const initialBoard = makeBoard({
      id: 'elbow-route',
      items: [
        { ...shape('A', 300, 180), width: 140, height: 100 },
        { ...shape('D', 690, 390, 'diamond'), width: 140, height: 100 },
      ],
    });
    await page.addInitScript(([key, board]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([board]));
    }, [STORAGE_KEY, initialBoard]);
    await openBoard(page, 'elbow-route');
    const source = page.locator('[data-obj-id="A"]');
    const diamond = page.locator('[data-obj-id="D"]');
    const line = page.locator('[data-conn-kind="elbowArrow"] .board-connector-line');
    await openShapePicker(page);
    await page.getByTestId('connector-elbowArrow').click();
    await source.click();
    await diamond.click();

    const checkRoute = async () => {
      const d = await line.getAttribute('d');
      const points = Array.from(d.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/g), ([, x, y]) => [Number(x), Number(y)]);
      const stored = await readBoard(page);
      const target = stored.items.find((item) => item.id === 'D');
      expect(stored.connectors[0]).toMatchObject({ kind: 'elbowArrow', fromId: 'A', toId: 'D' });
      expect(points).toHaveLength(3);
      expect(points[0][1]).toBe(points[1][1]);
      expect(points[1][0]).toBe(points[2][0]);
      expect(points[1][1]).toBeLessThan(points[2][1]);
      expect(points[2]).toEqual([target.x + target.width / 2, target.y + target.height * 0.02]);
      await expect(line).toHaveAttribute('marker-end', /conn-arrow-diamond/);
      return d;
    };

    const original = await checkRoute();
    const box = await source.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 35, { steps: 4 });
    await page.mouse.up();
    const moved = await checkRoute();
    expect(moved).not.toBe(original);

    await diamond.click();
    const handle = await diamond.locator('.board-resize-handle').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 50, handle.y + 40, { steps: 4 });
    await page.mouse.up();
    const resized = await checkRoute();
    expect(resized).not.toBe(moved);
    await page.reload();
    expect(await checkRoute()).toBe(resized);
  });

  test('a connector stays attached when either shape moves or resizes, and can be selected/deleted', async ({ page }) => {
    await seedBoards(page, [makeBoard({
      id: 'c-attach',
      items: [shape('A', 300, 250), shape('B', 750, 250)],
      connectors: [{ id: 'conn-1', fromId: 'A', toId: 'B', kind: 'arrow' }],
    })]);
    await openBoard(page, 'c-attach');

    const pathOf = () => page.locator('#connectorsLayer .board-connector path[stroke="transparent"]').first().getAttribute('d');
    const before = await pathOf();
    expect(before).toMatch(/^M /);

    // Move A down: the endpoints must be recomputed.
    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.move(a.x + 40, a.y + 40);
    await page.mouse.down();
    await page.mouse.move(a.x + 40, a.y + 200, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const afterMove = await pathOf();
    expect(afterMove).not.toBe(before);

    // Resize B: the far endpoint must move too.
    await page.mouse.click(a.x + 40, a.y + 240);
    await page.waitForTimeout(200);
    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.mouse.click(b.x + 40, b.y + 40);
    await page.waitForTimeout(200);
    const handle = await page.locator('[data-obj-id="B"] .board-resize-handle').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 70, handle.y + 50, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect(await pathOf()).not.toBe(afterMove);

    // The connector is selectable on its own, and deleting it removes only the connector.
    const itemsBefore = (await readBoard(page)).items.length;
    // Click an actual point on the stroke: an angled line's bounding-box centre can sit off the line.
    const onLine = await page.evaluate(() => {
      const p = document.querySelector('#connectorsLayer .board-connector path[stroke="transparent"]');
      const pt = p.getPointAtLength(p.getTotalLength() / 2);
      const s = new DOMPoint(pt.x, pt.y).matrixTransform(p.getScreenCTM());
      return { x: s.x, y: s.y };
    });
    await page.mouse.click(onLine.x, onLine.y);
    await page.waitForTimeout(300);
    expect(await page.locator('#connectorsLayer .board-connector.selected').count()).toBe(1);
    await page.keyboard.press('Delete');
    await page.waitForTimeout(400);
    expect((await readBoard(page)).connectors).toHaveLength(0);
    expect((await readBoard(page)).items).toHaveLength(itemsBefore);
  });
});

// ── 5. Quick Connect ──────────────────────────────────────────────────────
test.describe('Quick Connect — arrows around a selected shape', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('all four directional controls appear on selection and a click arms target mode', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'qc-arrows', items: [shape('A', 300, 250)] })]);
    await openBoard(page, 'qc-arrows');

    expect(await page.locator('.board-quick-connect-btn').count()).toBe(0);
    await page.mouse.click(340, 290);
    await page.waitForTimeout(300);
    expect(await page.locator('.board-quick-connect-btn').count()).toBe(4);
    for (const dir of ['up', 'down', 'left', 'right']) {
      await expect(page.locator(`[data-quick-dir="${dir}"]`)).toHaveCount(1);
    }

    // The controls sit outside the shape body and away from the resize handle.
    const node = await page.locator('[data-obj-id="A"]').boundingBox();
    const up = await page.locator('[data-quick-dir="up"]').boundingBox();
    const down = await page.locator('[data-quick-dir="down"]').boundingBox();
    expect(up.y + up.height).toBeLessThanOrEqual(node.y + 2);
    expect(down.y).toBeGreaterThanOrEqual(node.y + node.height - 2);

    await page.mouse.click(down.x + down.width / 2, down.y + down.height / 2);
    await page.waitForTimeout(300);
    await expect(page.locator('[data-testid="board-connector-banner"]')).toBeVisible();
    await expect(page.locator('[data-quick-dir="down"]')).toHaveClass(/board-quick-connect-active/);
  });

  test('click arrow then target creates an attached connector; the target is not moved or edited', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'qc-create', items: [shape('A', 300, 250), shape('B', 700, 400)] })]);
    await openBoard(page, 'qc-create');

    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2);
    await page.waitForTimeout(300);
    const down = await page.locator('[data-quick-dir="down"]').boundingBox();
    await page.mouse.click(down.x + down.width / 2, down.y + down.height / 2);
    await page.waitForTimeout(300);

    const bBefore = (await readBoard(page)).items.find((i) => i.id === 'B');
    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(500);

    const board = await readBoard(page);
    expect(board.connectors).toHaveLength(1);
    expect(board.connectors[0]).toMatchObject({ fromId: 'A', toId: 'B' });
    expect(board.connectors[0].kind).toBe('elbowArrow');
    // The target did not move and did not open its text editor.
    const bAfter = board.items.find((i) => i.id === 'B');
    expect(bAfter.x).toBe(bBefore.x);
    expect(bAfter.y).toBe(bBefore.y);
    expect(await page.locator('[data-obj-id="B"] input').count()).toBe(0);
    // The temporary mode ended.
    await expect(page.locator('[data-testid="board-connector-banner"]')).toHaveCount(0);

    // Endpoints meet the visible silhouette (not the invisible bounding box, and not the centre).
    // Measured as the distance from each endpoint to the shape's rendered SVG outline.
    const gaps = await page.evaluate(() => {
      const layer = document.querySelector('#connectorsLayer');
      const lctm = layer.getScreenCTM();
      const distToPath = (pathEl, sx, sy) => {
        const ctm = pathEl.getScreenCTM();
        const pt = new DOMPoint(sx, sy).matrixTransform(ctm.inverse());
        const len = pathEl.getTotalLength();
        let min = Infinity;
        for (let i = 0; i <= 600; i += 1) {
          const q = pathEl.getPointAtLength((i / 600) * len);
          const d = Math.hypot(q.x - pt.x, q.y - pt.y);
          if (d < min) min = d;
        }
        return min * Math.hypot(ctm.a, ctm.b);
      };
      const p = document.querySelector('#connectorsLayer .board-connector path[stroke="transparent"]');
      const a = p.getPointAtLength(0);
      const b = p.getPointAtLength(p.getTotalLength());
      const s1 = new DOMPoint(a.x, a.y).matrixTransform(lctm);
      const s2 = new DOMPoint(b.x, b.y).matrixTransform(lctm);
      const pathOf = (id) => document.querySelector(`[data-obj-id="${id}"] .board-shape-path`);
      return { start: distToPath(pathOf('A'), s1.x, s1.y), end: distToPath(pathOf('B'), s2.x, s2.y) };
    });
    expect(gaps.start).toBeLessThan(1.5); // leaves A's silhouette
    expect(gaps.end).toBeLessThan(1.5); // meets B's silhouette
    // Neither end is at its shape's centre (that would be the old broken centre-to-centre line).
    const d = await page.locator('#connectorsLayer .board-connector path[stroke="transparent"]').first().getAttribute('d');
    const nums = d.match(/-?\d+(?:\.\d+)?/g).map(Number);
    const [x1, y1, x2, y2] = nums;
    expect(Math.hypot(x1 - (a.x + a.width / 2), y1 - (a.y + a.height / 2))).toBeGreaterThan(5);
    expect(Math.hypot(x2 - (b.x + b.width / 2), y2 - (b.y + b.height / 2))).toBeGreaterThan(5);
  });

  test('empty canvas, Escape and a self-click cancel cleanly; duplicates are prevented', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'qc-cancel', items: [shape('A', 300, 250), shape('B', 700, 250)] })]);
    await openBoard(page, 'qc-cancel');

    const arm = async (dir = 'right') => {
      const a = await page.locator('[data-obj-id="A"]').boundingBox();
      await page.mouse.click(a.x + 40, a.y + 40);
      await page.waitForTimeout(250);
      const d = await page.locator(`[data-quick-dir="${dir}"]`).boundingBox();
      await page.mouse.click(d.x + d.width / 2, d.y + d.height / 2);
      await page.waitForTimeout(250);
    };

    // Empty canvas cancels.
    await arm();
    await page.mouse.click(1050, 150);
    await page.waitForTimeout(300);
    await expect(page.locator('[data-testid="board-connector-banner"]')).toHaveCount(0);
    expect((await readBoard(page)).connectors).toHaveLength(0);

    // Escape cancels.
    await arm();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await expect(page.locator('[data-testid="board-connector-banner"]')).toHaveCount(0);
    expect((await readBoard(page)).connectors).toHaveLength(0);

    // Clicking the source itself is ignored: mode stays armed and no self-connection is created.
    await arm();
    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2);
    await expect(page.locator('[data-testid="board-connector-banner"]')).toBeVisible();
    expect((await readBoard(page)).connectors).toHaveLength(0);

    // Complete the still-armed interaction directly; do not click its active direction again.
    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(400);
    expect((await readBoard(page)).connectors).toHaveLength(1);
    await arm();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(400);
    expect((await readBoard(page)).connectors).toHaveLength(1);
  });

  test('Ctrl+Z removes a quick connector, and the connector survives moving a shape', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'qc-undo', items: [shape('A', 300, 250), shape('B', 700, 250)] })]);
    await openBoard(page, 'qc-undo');

    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2);
    await page.waitForTimeout(250);
    const down = await page.locator('[data-quick-dir="down"]').boundingBox();
    await page.mouse.click(down.x + down.width / 2, down.y + down.height / 2);
    await page.waitForTimeout(250);
    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(500);
    expect((await readBoard(page)).connectors).toHaveLength(1);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(500);
    expect((await readBoard(page)).connectors).toHaveLength(0);

    // Redo brings it back, then moving A keeps the line attached.
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(500);
    expect((await readBoard(page)).connectors).toHaveLength(1);
    const pathBefore = await page.locator('#connectorsLayer .board-connector path[stroke="transparent"]').first().getAttribute('d');
    const a2 = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.move(a2.x + 40, a2.y + 40);
    await page.mouse.down();
    await page.mouse.move(a2.x + 40, a2.y + 190, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(500);
    const pathAfter = await page.locator('#connectorsLayer .board-connector path[stroke="transparent"]').first().getAttribute('d');
    expect(pathAfter).not.toBe(pathBefore);
    expect((await readBoard(page)).connectors).toHaveLength(1);
  });
});

// ── 6. Connector geometry against real silhouettes ────────────────────────────
// The gap bug: endpoints were computed against the invisible bounding box, so arrows stopped short
// of circles / diamonds / other silhouettes. These tests measure the real rendered geometry: the
// distance from each connector endpoint to the target shape's actual SVG outline must be sub-pixel.
test.describe('Connector geometry — endpoints meet the visible silhouette', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  // Distance (px) from a connector endpoint to a shape's rendered outline, measured in the browser by
  // sampling the SVG path. Sub-pixel values mean the line visually touches the shape.
  async function endpointGaps(page) {
    return page.evaluate(() => {
      const layer = document.querySelector('#connectorsLayer');
      const lctm = layer.getScreenCTM();
      const distToPath = (pathEl, sx, sy) => {
        const ctm = pathEl.getScreenCTM();
        const pt = new DOMPoint(sx, sy).matrixTransform(ctm.inverse());
        const len = pathEl.getTotalLength();
        let min = Infinity;
        for (let i = 0; i <= 600; i += 1) {
          const q = pathEl.getPointAtLength((i / 600) * len);
          const d = Math.hypot(q.x - pt.x, q.y - pt.y);
          if (d < min) min = d;
        }
        return min * Math.hypot(ctm.a, ctm.b);
      };
      const pathOf = (id) => document.querySelector(`[data-obj-id="${id}"] .board-shape-path`);
      return Array.from(document.querySelectorAll('#connectorsLayer .board-connector')).map((g) => {
        const p = g.querySelector('path[stroke="transparent"]');
        // Use the path's real start/end points rather than parsing `d`: elbow and curved routes carry
        // extra control/corner coordinates, so the 3rd/4th numbers are not the endpoint.
        const total = p.getTotalLength();
        const a = p.getPointAtLength(0);
        const b = p.getPointAtLength(total);
        const s1 = new DOMPoint(a.x, a.y).matrixTransform(lctm);
        const s2 = new DOMPoint(b.x, b.y).matrixTransform(lctm);
        return {
          id: g.getAttribute('data-conn-id'),
          fromId: g.getAttribute('data-from'),
          toId: g.getAttribute('data-to'),
          start: distToPath(pathOf(g.getAttribute('data-from')), s1.x, s1.y),
          end: distToPath(pathOf(g.getAttribute('data-to')), s2.x, s2.y),
        };
      });
    });
  }

  test('rectangle-to-circle and rectangle-to-diamond endpoints touch the silhouette', async ({ page }) => {
    await seedBoards(page, [makeBoard({
      id: 'geo-r-cd',
      items: [shape('R', 200, 200, 'rect'), shape('C', 600, 200, 'circle'), shape('D', 900, 200, 'diamond')],
      connectors: [
        { id: 'c1', fromId: 'R', toId: 'C', kind: 'arrow' },
        { id: 'c2', fromId: 'R', toId: 'D', kind: 'arrow' },
      ],
    })]);
    await openBoard(page, 'geo-r-cd');
    // The connector <g> must expose its endpoints for the geometry check.
    await expect(page.locator('#connectorsLayer .board-connector')).toHaveCount(2);
    const gaps = await endpointGaps(page);
    for (const g of gaps) {
      expect(g.start).toBeLessThan(1.5); // leaves the source silhouette
      expect(g.end).toBeLessThan(1.5); // meets the target silhouette (no gap)
    }
  });

  test('circle-to-diamond endpoints touch both silhouettes', async ({ page }) => {
    await seedBoards(page, [makeBoard({
      id: 'geo-c-d',
      items: [shape('C', 300, 250, 'circle'), shape('D', 800, 250, 'diamond')],
      connectors: [{ id: 'c1', fromId: 'C', toId: 'D', kind: 'arrow' }],
    })]);
    await openBoard(page, 'geo-c-d');
    const gaps = await endpointGaps(page);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].start).toBeLessThan(1.5);
    expect(gaps[0].end).toBeLessThan(1.5);
  });

  test('endpoints stay attached after moving and resizing either shape', async ({ page }) => {
    await seedBoards(page, [makeBoard({
      id: 'geo-move',
      items: [shape('C', 300, 250, 'circle'), shape('D', 800, 250, 'diamond')],
      connectors: [{ id: 'c1', fromId: 'C', toId: 'D', kind: 'arrow' }],
    })]);
    await openBoard(page, 'geo-move');

    // Move the circle down.
    const c = await page.locator('[data-obj-id="C"]').boundingBox();
    await page.mouse.move(c.x + 30, c.y + 30);
    await page.mouse.down();
    await page.mouse.move(c.x + 30, c.y + 150, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    let gaps = await endpointGaps(page);
    expect(gaps[0].start).toBeLessThan(1.5);
    expect(gaps[0].end).toBeLessThan(1.5);

    // Resize the diamond.
    await page.mouse.click(c.x + 30, c.y + 190);
    await page.waitForTimeout(200);
    const d = await page.locator('[data-obj-id="D"]').boundingBox();
    await page.mouse.click(d.x + d.width / 2, d.y + d.height / 2);
    await page.waitForTimeout(200);
    const handle = await page.locator('[data-obj-id="D"] .board-resize-handle').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 70, handle.y + 50, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    gaps = await endpointGaps(page);
    expect(gaps[0].start).toBeLessThan(1.5);
    expect(gaps[0].end).toBeLessThan(1.5);
    // The connector still exists and is a single object.
    expect((await readBoard(page)).connectors).toHaveLength(1);
  });

  test('all connector kinds still touch the silhouette (straight, elbow, curved, dashed, double)', async ({ page }) => {
    await seedBoards(page, [makeBoard({
      id: 'geo-kinds',
      items: [shape('C', 250, 300, 'circle'), shape('D', 800, 300, 'diamond')],
      connectors: [
        { id: 'k1', fromId: 'C', toId: 'D', kind: 'line' },
        { id: 'k2', fromId: 'C', toId: 'D', kind: 'elbowArrow' },
        { id: 'k3', fromId: 'C', toId: 'D', kind: 'curvedArrow' },
        { id: 'k4', fromId: 'C', toId: 'D', kind: 'dashed' },
        { id: 'k5', fromId: 'C', toId: 'D', kind: 'doubleArrow' },
      ],
    })]);
    await openBoard(page, 'geo-kinds');
    const gaps = await endpointGaps(page);
    expect(gaps).toHaveLength(5);
    for (const g of gaps) {
      expect(g.start).toBeLessThan(1.5);
      expect(g.end).toBeLessThan(1.5);
    }
  });
});

// ── 7. Selection visuals — no misleading rectangle around non-rectangular shapes ──
test.describe('Selection visuals — silhouette-hugging, no rectangular frame', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('selecting a circle or diamond draws no rectangular outline or box-shadow', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'sel-shape', items: [shape('C', 400, 250, 'circle'), shape('D', 800, 250, 'diamond')] })]);
    await openBoard(page, 'sel-shape');

    for (const id of ['C', 'D']) {
      const box = await page.locator(`[data-obj-id="${id}"]`).boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(300);
      const style = await page.evaluate((oid) => {
        const el = document.querySelector(`[data-obj-id="${oid}"]`);
        const cs = getComputedStyle(el);
        return { outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, boxShadow: cs.boxShadow, pathStroke: getComputedStyle(el.querySelector('.board-shape-path')).stroke };
      }, id);
      // No rectangular frame…
      expect(style.outlineStyle).toBe('none');
      expect(style.boxShadow).toBe('none');
      // …but the silhouette itself is clearly highlighted.
      expect(style.pathStroke).toBe('rgb(37, 99, 235)');
      await expect(page.locator(`[data-obj-id="${id}"]`)).toHaveClass(/selected/);
    }
  });

  test('a rectangular shape is highlighted by its own outline, not an extra frame', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'sel-rect', items: [shape('R', 400, 250, 'rect')] })]);
    await openBoard(page, 'sel-rect');
    const box = await page.locator('[data-obj-id="R"]').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);
    const style = await page.evaluate(() => {
      const el = document.querySelector('[data-obj-id="R"]');
      const cs = getComputedStyle(el);
      return { outlineStyle: cs.outlineStyle, boxShadow: cs.boxShadow, pathStroke: getComputedStyle(el.querySelector('.board-shape-path')).stroke };
    });
    // No extra rectangular frame; the shape's own border carries the highlight.
    expect(style.outlineStyle).toBe('none');
    expect(style.boxShadow).toBe('none');
    expect(style.pathStroke).toBe('rgb(37, 99, 235)');
  });

  test('resize handle is visible but small on a selected shape, and resize still works', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'sel-handle', items: [shape('C', 400, 250, 'circle')] })]);
    await openBoard(page, 'sel-handle');
    const box = await page.locator('[data-obj-id="C"]').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);
    const handle = page.locator('[data-obj-id="C"] .board-resize-handle');
    await expect(handle).toHaveCSS('opacity', '1');
    const hb = await handle.boundingBox();
    expect(hb.width).toBeLessThanOrEqual(14); // unobtrusive
    const before = (await readBoard(page)).items[0].width;
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + 60, hb.y + 40, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect((await readBoard(page)).items[0].width).toBeGreaterThan(before);
  });

  test('multi-selection, move and text editing still work on shapes', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'sel-multi', items: [shape('A', 300, 250, 'circle'), shape('B', 600, 250, 'diamond')] })]);
    await openBoard(page, 'sel-multi');
    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2);
    await page.waitForTimeout(200);
    await page.keyboard.down('Shift');
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.keyboard.up('Shift');
    await page.waitForTimeout(300);
    const sel = await page.evaluate(() => Array.from(document.querySelectorAll('.board-shape-body.selected')).map((e) => e.getAttribute('data-obj-id')));
    expect(sel.sort()).toEqual(['A', 'B']);

    // Move both.
    await page.mouse.move(a.x + 30, a.y + 30);
    await page.mouse.down();
    await page.mouse.move(a.x + 30, a.y + 120, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const moved = await readBoard(page);
    expect(moved.items.find((i) => i.id === 'A').y).toBeGreaterThan(250);

    // Text edit on a shape.
    const a2 = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.dblclick(a2.x + a2.width / 2, a2.y + a2.height / 2);
    await page.waitForTimeout(300);
    await page.locator('[data-obj-id="A"] input').fill('วงกลม');
    await page.keyboard.press('Enter');
    // ข้อความบันทึกหลังหยุดพิมพ์ 500ms
    await expect.poll(async () => (await readBoard(page)).items.find((i) => i.id === 'A').text).toBe('วงกลม');
  });
});

test.describe('Shape aspect ratio resize', () => {
  for (const mode of ['locked', 'released', 'free', 'minimum']) {
    test(mode, async ({ page }) => {
      await loginAs(page);
      const start = { ...shape('A', 300, 250), width: 160, height: 120 };
      await seedBoards(page, [makeBoard({ id: 'aspect-ratio', items: [start] })]);
      await openBoard(page, 'aspect-ratio');

      const node = page.locator('[data-obj-id="A"]');
      await node.click();
      const original = await node.boundingBox();
      const handle = await node.locator('.board-resize-handle').boundingBox();
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      const scale = original.width / start.width;
      const expectSize = async (width, height) => {
        await expect.poll(async () => {
          const box = await node.boundingBox();
          return {
            x: Math.round(box.x - original.x),
            y: Math.round(box.y - original.y),
            width: Math.round(box.width / scale),
            height: Math.round(box.height / scale),
          };
        }).toEqual({ x: 0, y: 0, width, height });
      };

      if (mode === 'locked' || mode === 'minimum') await page.keyboard.down('Shift');
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(
        x + (mode === 'minimum' ? -200 : 100) * scale,
        y + (mode === 'minimum' ? -150 : 0) * scale,
      );
      if (mode === 'released') {
        await page.keyboard.down('Shift');
        await expectSize(224, 168);
        await page.keyboard.up('Shift');
        await expectSize(260, 120);
      } else if (mode === 'minimum') {
        await expectSize(64, 48);
      } else if (mode === 'locked') {
        await expectSize(224, 168);
      } else {
        await expectSize(260, 120);
      }

      await page.mouse.up();
      await expect(node).toHaveClass(/selected/);
    });
  }
});
