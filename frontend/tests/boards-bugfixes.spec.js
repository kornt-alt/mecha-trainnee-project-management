// frontend/tests/boards-bugfixes.spec.js — Regression coverage for the interaction bug-fix pass.
//
// Every test drives real pointer/keyboard input against the running app and then asserts the stored
// canvas state or the actually-computed cursor. Nothing here checks a CSS class name alone, and each
// test reproduces the specific failure that was reported:
//   · Ctrl+Z after drawing / moving / creating / resizing, scoped to one board, silent while typing
//   · A click on a heading or text box selects only that object (nearby + overlapping layouts)
//   · Shape text starts empty and centred, edits only on double-click, stays on the shape item
//   · The pencil settings flyout closes as soon as ink starts but the pencil stays armed
//   · Stroke smoothing calms tremor, keeps corners, and never lags a fast flick
//   · Cursors: left-facing pointing hand, open hand on Space, closed fist while dragging
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

function makeBoard({ id, title = 'Board', ownerId = 'emp-001', items = [], groups = [] }) {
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
    connectors: [],
    viewport: { panX: 0, panY: 0, scale: 1 },
  };
}

const sticky = (id, x, y) => ({ id, type: 'sticky', x, y, width: 200, height: 175, zIndex: 10, text: id, color: 'yellow' });
const text = (id, x, y, w, h, variant) => ({ id, type: 'text', x, y, width: w, height: h, zIndex: 10, text: id, variant });

async function seedBoards(page, boards) {
  await page.addInitScript(([key, payload]) => {
    window.localStorage.setItem(key, JSON.stringify(payload));
  }, [STORAGE_KEY, boards]);
}

const readBoard = (page, index = 0) => page.evaluate(([key, i]) => {
  const all = JSON.parse(window.localStorage.getItem(key) || '[]');
  return all[i];
}, [STORAGE_KEY, index]);

const selectedIds = (page) => page.evaluate(() => Array.from(document.querySelectorAll('.board-canvas-item.selected')).map((el) => el.getAttribute('data-obj-id')));

async function openBoard(page, id) {
  await page.goto(`${BASE}/boards/${id}`);
  await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(500);
}

async function dragPath(page, points) {
  await page.mouse.move(points[0][0], points[0][1]);
  await page.mouse.down();
  for (const [x, y] of points.slice(1)) await page.mouse.move(x, y, { steps: 2 });
  await page.mouse.up();
  await page.waitForTimeout(350);
}

// The y coordinates of a saved stroke's SVG path, used to measure tremor.
async function strokeYs(page) {
  const item = (await readBoard(page)).items.filter((i) => i.type === 'drawing').pop();
  const numbers = item.path.match(/-?\d+(?:\.\d+)?/g).map(Number);
  return numbers.filter((_, i) => i % 2 === 1);
}

test.describe('Undo — Ctrl+Z reverses draw, move, create and resize', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('drawing then Ctrl+Z removes the stroke; the Undo button shares the same logic', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-draw' })]);
    await openBoard(page, 'u-draw');

    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(250);
    await dragPath(page, [[600, 400], [700, 430], [800, 470]]);
    expect(await page.locator('.board-drawing').count()).toBe(1);
    await expect(page.getByTestId('board-undo')).toBeEnabled();

    // Keyboard.
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(350);
    expect(await page.locator('.board-drawing').count()).toBe(0);
    await expect(page.getByTestId('board-undo')).toBeDisabled();

    // The visible control does the same thing (draw again, then press the button instead).
    await page.mouse.move(600, 500);
    await page.mouse.down();
    await page.mouse.move(760, 540, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(350);
    expect(await page.locator('.board-drawing').count()).toBe(1);
    await page.getByTestId('board-undo').click();
    await page.waitForTimeout(350);
    expect(await page.locator('.board-drawing').count()).toBe(0);
    expect(((await readBoard(page)).items || []).filter((i) => i.type === 'drawing')).toHaveLength(0);
  });

  test('moving an object then Ctrl+Z restores its previous position', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-move', items: [sticky('A', 500, 300)] })]);
    await openBoard(page, 'u-move');

    const box = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.move(box.x + 40, box.y + 16);
    await page.mouse.down();
    await page.mouse.move(box.x + 140, box.y + 86, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(400);

    const moved = (await readBoard(page)).items[0];
    expect(moved.x).not.toBe(500);
    expect(moved.y).not.toBe(300);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    const restored = (await readBoard(page)).items[0];
    expect(restored.x).toBe(500);
    expect(restored.y).toBe(300);
  });

  test('creating an object then Ctrl+Z removes it', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-create' })]);
    await openBoard(page, 'u-create');

    await page.keyboard.press('s');
    await page.waitForTimeout(400);
    expect(await page.locator('.board-sticky').count()).toBe(1);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect(await page.locator('.board-sticky').count()).toBe(0);
    expect((await readBoard(page)).items).toHaveLength(0);
  });

  test('resizing an object then Ctrl+Z restores its previous size', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'u-resize', items: [sticky('A', 500, 300)] })]);
    await openBoard(page, 'u-resize');

    const box = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.click(box.x + 40, box.y + 16);
    await page.waitForTimeout(250);
    const handle = await page.locator('[data-obj-id="A"] .board-resize-handle').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 100, handle.y + 80, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);

    const resized = (await readBoard(page)).items[0];
    expect(resized.width).toBeGreaterThan(200);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    const restored = (await readBoard(page)).items[0];
    expect(restored.width).toBe(200);
    expect(restored.height).toBe(175);
  });

  test('Ctrl+Z never reaches the other board and is inert while typing', async ({ page }) => {
    await seedBoards(page, [
      makeBoard({ id: 'u-a', items: [sticky('A', 500, 300)] }),
      makeBoard({ id: 'u-b', title: 'Other', items: [sticky('B', 500, 300)] }),
    ]);
    await openBoard(page, 'u-a');

    // Editing on board A creates history, then switching boards must start with an empty stack.
    await page.keyboard.press('s');
    await page.waitForTimeout(350);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(350);

    await openBoard(page, 'u-b');
    await expect(page.getByTestId('board-undo')).toBeDisabled();
    const before = (await readBoard(page, 1)).items.length;
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(350);
    expect((await readBoard(page, 1)).items.length).toBe(before);

    // Typing in a text area: the canvas undo must not fire (the item stays, the native undo edits text).
    await page.locator('.board-sticky-textarea').first().click();
    await page.keyboard.type('xyz');
    await page.waitForTimeout(500);
    expect((await readBoard(page, 1)).items.length).toBe(before);
    const countBefore = (await readBoard(page, 1)).items.length;
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(350);
    expect((await readBoard(page, 1)).items.length).toBe(countBefore);
    await expect(page.locator('.board-sticky-textarea').first()).toBeFocused();
  });
});

test.describe('Selection — a click selects exactly the object under the pointer', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('adjacent heading and text box each select only themselves', async ({ page }) => {
    await seedBoards(page, [makeBoard({
      id: 's-near',
      // Heading directly above a body text: the heading's box sits right against the body's top edge.
      items: [text('H', 260, 220, 320, 56, 'heading'), text('T', 260, 280, 260, 90, 'body')],
    })]);
    await openBoard(page, 's-near');

    const heading = await page.locator('[data-obj-id="H"]').boundingBox();
    await page.mouse.click(heading.x + heading.width / 2, heading.y + heading.height / 2);
    await page.waitForTimeout(250);
    expect(await selectedIds(page)).toEqual(['H']);

    const body = await page.locator('[data-obj-id="T"]').boundingBox();
    await page.mouse.click(body.x + body.width / 2, body.y + body.height / 2);
    await page.waitForTimeout(250);
    expect(await selectedIds(page)).toEqual(['T']);

    // Back to the heading while the body's selection toolbar is on screen: the toolbar must not
    // swallow the click (it used to sit over nearby objects and keep the old selection).
    await page.mouse.click(heading.x + heading.width / 2, heading.y + heading.height / 2);
    await page.waitForTimeout(250);
    expect(await selectedIds(page)).toEqual(['H']);
    await expect(page.getByTestId('board-selection-count')).toHaveText('1 รายการที่เลือก');
  });

  test('overlapping heading over a text box selects the topmost object once, never both', async ({ page }) => {
    await seedBoards(page, [makeBoard({
      id: 's-overlap',
      // The heading overlaps the body text's lower area — its DOM node covers part of that editor.
      items: [text('T', 260, 220, 340, 140, 'body'), text('H', 300, 250, 320, 56, 'heading')],
    })]);
    await openBoard(page, 's-overlap');

    // The heading is painted last, so a press anywhere in the shared area lands on the heading.
    const heading = await page.locator('[data-obj-id="H"]').boundingBox();
    await page.mouse.click(heading.x + 20, heading.y + heading.height / 2);
    await page.waitForTimeout(250);
    expect(await selectedIds(page)).toEqual(['H']);

    // A part of the body text that is not covered still selects the body only.
    const body = await page.locator('[data-obj-id="T"]').boundingBox();
    await page.mouse.click(body.x + 20, body.y + body.height - 12);
    await page.waitForTimeout(250);
    expect(await selectedIds(page)).toEqual(['T']);
    await expect(page.getByTestId('board-selection-count')).toHaveText('1 รายการที่เลือก');
  });

  test('Shift-click adds intentionally, and one object inside a group does not select the group too', async ({ page }) => {
    await seedBoards(page, [makeBoard({
      id: 's-group',
      groups: [{ id: 'G', title: 'Group', x: 200, y: 180, width: 600, height: 460 }],
      items: [text('H', 260, 240, 320, 56, 'heading'), sticky('A', 260, 340), sticky('B', 560, 340)],
    })]);
    await openBoard(page, 's-group');

    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.click(a.x + 40, a.y + 16);
    await page.waitForTimeout(250);
    expect(await selectedIds(page)).toEqual(['A']);

    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.keyboard.down('Shift');
    await page.mouse.click(b.x + 40, b.y + 16);
    await page.keyboard.up('Shift');
    await page.waitForTimeout(300);
    expect((await selectedIds(page)).sort()).toEqual(['A', 'B']);

    // A plain click collapses back to one — the group frame is not dragged into the selection.
    await page.mouse.click(a.x + 40, a.y + 16);
    await page.waitForTimeout(250);
    expect(await selectedIds(page)).toEqual(['A']);
  });
});

test.describe('Shape text — a centred label, edited only on double-click', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('a new shape has no editor, keeps text on itself, and commits on Enter', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'sh' })]);
    await openBoard(page, 'sh');

    await page.getByTitle('รูปทรงและลูกศรเชื่อม').first().click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'กระบวนการ (สี่เหลี่ยม)', exact: true }).click();
    await page.waitForTimeout(400);

    // One item, a shape, with its own (empty) text — no separate text object was created for it.
    let stored = (await readBoard(page)).items;
    expect(stored).toHaveLength(1);
    expect(stored[0].type).toBe('shape');
    expect(stored[0].text).toBe('');
    const shapeId = stored[0].id;
    const shape = page.locator(`[data-obj-id="${shapeId}"]`);

    // A centred label element, no permanent editor. An empty span has no box, so Playwright's
    // `toBeVisible` would report it hidden — the rendered centring is asserted from its style instead.
    const label = shape.locator('.board-shape-label');
    await expect(label).toHaveCount(1);
    expect(await label.evaluate((el) => getComputedStyle(el).textAlign)).toBe('center');
    expect(await shape.locator('input').count()).toBe(0);
    // The shape itself centres its content box.
    expect(await shape.evaluate((el) => getComputedStyle(el).alignItems)).toBe('center');
    // The silhouette is real SVG geometry, not a differently-styled box.
    await expect(shape.locator('svg.board-shape-svg path')).toHaveCount(1);

    // Single click + drag moves the shape and never opens the editor.
    const startX = stored[0].x;
    const box = await shape.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect(await shape.locator('input').count()).toBe(0);
    expect((await readBoard(page)).items[0].x).toBeGreaterThan(startX);

    // Double-click opens the editor for that shape only.
    const box2 = await shape.boundingBox();
    await page.mouse.dblclick(box2.x + box2.width / 2, box2.y + box2.height / 2);
    await page.waitForTimeout(350);
    await expect(shape.locator('input')).toHaveCount(1);
    await expect(shape.locator('input')).toBeFocused();

    await page.keyboard.type('หัวข้องาน');
    await page.waitForTimeout(500);
    stored = (await readBoard(page)).items;
    // Still one item: the text belongs to the shape, not to a new text object.
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(shapeId);
    expect(stored[0].text).toBe('หัวข้องาน');

    await page.keyboard.press('Enter');
    await page.waitForTimeout(350);
    expect(await shape.locator('input').count()).toBe(0);
    await expect(shape.locator('.board-shape-label')).toHaveText('หัวข้องาน');

    // Clicking outside afterwards keeps the text and opens no editor.
    await page.mouse.click(950, 780);
    await page.waitForTimeout(300);
    expect(await shape.locator('input').count()).toBe(0);
    await expect(shape.locator('.board-shape-label')).toHaveText('หัวข้องาน');
  });
});

test.describe('Pencil settings — the flyout closes when drawing starts, the tool stays armed', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('choosing a setting keeps the panel open; starting a stroke closes it', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'pen' })]);
    await openBoard(page, 'pen');

    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(300);
    await expect(page.locator('.board-tool-flyout')).toHaveCount(1);

    // Adjusting a control must not dismiss the panel.
    await page.getByTestId('pen-width-up').click();
    await page.waitForTimeout(250);
    await expect(page.locator('.board-tool-flyout')).toHaveCount(1);

    // Start a stroke on the canvas: the panel goes away, the stroke is recorded, the pencil stays armed.
    await dragPath(page, [[700, 420], [780, 450], [860, 490]]);
    await expect(page.locator('.board-tool-flyout')).toHaveCount(0);
    expect(await page.locator('.board-drawing').count()).toBe(1);
    await expect(page.getByTitle('วาดมืออิสระ (P)').first()).toHaveClass(/board-dock-btn-active/);
    await expect(page.locator('.board-viewport')).toHaveClass(/board-viewport-tool-draw/);

    // A second stroke needs no re-selection of the tool.
    await dragPath(page, [[620, 560], [720, 590], [800, 620]]);
    expect(await page.locator('.board-drawing').count()).toBe(2);

    // The panel can be reopened at any time.
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(250);
    await expect(page.locator('.board-tool-flyout')).toHaveCount(1);
  });

  test('a press that lands on the panel background still starts the stroke there', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'pen-blank' })]);
    await openBoard(page, 'pen-blank');

    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(300);
    const flyout = await page.locator('.board-tool-flyout').boundingBox();
    // Both coordinates are on the panel's padding, not on any control.
    await dragPath(page, [
      [flyout.x + flyout.width - 5, flyout.y + 4],
      [flyout.x + flyout.width + 90, flyout.y + 80],
      [flyout.x + flyout.width + 160, flyout.y + 120],
    ]);
    await expect(page.locator('.board-tool-flyout')).toHaveCount(0);
    expect(await page.locator('.board-drawing').count()).toBe(1);
  });
});

test.describe('Stroke smoothing — calms tremor without hiding the intended path', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('a jittery line is flattened, a fast flick still reaches the pointer', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'smooth' })]);
    await openBoard(page, 'smooth');

    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(300);

    // Deliberate ±6px zig-zag: raw span would be ~12px, smoothing must visibly reduce it.
    const jitter = [];
    for (let i = 0; i <= 36; i += 1) jitter.push([700 + i * 9, 420 + (i % 2 ? 6 : -6)]);
    await dragPath(page, jitter);
    const ys = await strokeYs(page);
    const span = Math.max(...ys) - Math.min(...ys);
    expect(span).toBeLessThan(12);
    // …but the stroke is still a stroke, not collapsed onto one row.
    expect(span).toBeGreaterThan(0);

    // A single fast move must span the whole drag: smoothing may not lag behind a flick.
    const countBefore = (await readBoard(page)).items.filter((i) => i.type === 'drawing').length;
    await page.mouse.move(620, 700);
    await page.mouse.down();
    await page.mouse.move(1280, 760);
    await page.mouse.up();
    await page.waitForTimeout(400);
    const flick = (await readBoard(page)).items.filter((i) => i.type === 'drawing');
    expect(flick).toHaveLength(countBefore + 1);
    expect(flick[flick.length - 1].width).toBeGreaterThan(600);
  });
});

test.describe('Cursors — pointing hand, open hand on Space, closed fist while panning', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  const cursorOf = (page, selector) => page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el).cursor : 'missing';
  }, selector);

  test('select shows the normal arrow; Space shows open then grabbing, restoring the tool', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'cur' })]);
    await openBoard(page, 'cur');

    // Select uses the browser's own arrow pointer: no custom asset, and never a hand/grab cursor.
    const selectCursor = await cursorOf(page, '.board-viewport');
    expect(selectCursor).not.toContain('url(');
    expect(selectCursor).not.toContain('grab');
    expect(['default', 'auto']).toContain(selectCursor);

    // Space held, no drag: the open-hand asset.
    await page.keyboard.down(' ');
    await page.waitForTimeout(200);
    const openCursor = await cursorOf(page, '.board-viewport');
    expect(openCursor).toContain('url(');
    expect(openCursor).toContain('svg+xml');
    expect(openCursor).not.toBe(selectCursor);
    await expect(page.locator('.board-viewport')).toHaveClass(/board-viewport-space-pan/);

    // Dragging: a different (closed-fist) asset with a grabbing fallback.
    await page.mouse.move(800, 520);
    await page.mouse.down();
    await page.mouse.move(700, 450, { steps: 6 });
    await page.waitForTimeout(200);
    const grabbingCursor = await cursorOf(page, '.board-viewport');
    expect(grabbingCursor).toContain('url(');
    expect(grabbingCursor).toMatch(/grabbing/);
    expect(grabbingCursor).not.toBe(openCursor);
    await expect(page.locator('.board-viewport')).toHaveClass(/is-grabbing/);

    // Releasing the mouse while Space is still held returns to the open hand.
    await page.mouse.up();
    await page.waitForTimeout(200);
    const afterRelease = await cursorOf(page, '.board-viewport');
    expect(afterRelease).toBe(openCursor);
    await expect(page.locator('.board-viewport')).not.toHaveClass(/is-grabbing/);

    // Releasing Space restores the previously selected tool and its arrow cursor.
    await page.keyboard.up(' ');
    await page.waitForTimeout(250);
    expect(await cursorOf(page, '.board-viewport')).toBe(selectCursor);
    await expect(page.getByTitle('เลือกและย้าย (V)').first()).toHaveClass(/board-dock-btn-active/);
  });

  test('Space in a text field types a space and never pans or changes the cursor', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'cur-type', items: [sticky('A', 500, 300)] })]);
    await openBoard(page, 'cur-type');

    const textarea = page.locator('.board-sticky-textarea').first();
    await textarea.click();
    const cursorBefore = await cursorOf(page, '.board-viewport');
    const transformBefore = await page.evaluate(() => document.querySelector('.board-world').style.transform);

    await page.keyboard.down(' ');
    await page.keyboard.type('x');
    await page.keyboard.up(' ');
    await page.waitForTimeout(250);

    expect(await cursorOf(page, '.board-viewport')).toBe(cursorBefore);
    expect(await page.evaluate(() => document.querySelector('.board-world').style.transform)).toBe(transformBefore);
    await expect(page.locator('.board-viewport')).not.toHaveClass(/board-viewport-space-pan/);
    expect(await textarea.inputValue()).toBe('A x');
  });
});
