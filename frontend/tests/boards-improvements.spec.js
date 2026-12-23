// frontend/tests/boards-improvements.spec.js — Board delete-from-overview + free drawing tools.
//
// Covers the nine interaction improvements with real browser gestures (never CSS inspection):
//   · Delete from the overview, owner-only, with a confirmation step
//   · Pencil: free colour, numeric thickness, live preview, armed until another tool is chosen
//   · Marker looks visibly different from the ballpoint at the same nominal width
//   · Ctrl+Z undo (with a visible control) scoped to the active board and never while typing
//   · Spacebar hold = temporary pan, restoring the previous tool on release
//   · A plain click selects exactly one object
//   · The shape picker is icon-only with accessible names
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

function makeBoard({ id, title, ownerId = 'emp-001', items = [], groups = [] }) {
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

const sticky = (id, x, y, zIndex = 10) => ({
  id, type: 'sticky', x, y, width: 200, height: 175, zIndex, text: id, color: 'yellow',
});

async function seedBoards(page, boards) {
  await page.addInitScript(([key, payload]) => {
    window.localStorage.setItem(key, JSON.stringify(payload));
  }, [STORAGE_KEY, boards]);
}

const readBoards = (page) => page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) || '[]'), STORAGE_KEY);

// The free colour picker is a native <input type="color">; React's value tracker swallows a plain
// `el.value = ...`, so the native setter plus an input event is used to simulate a real pick.
async function pickColor(page, hex) {
  await page.getByTestId('pen-color-picker').evaluate((el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, hex);
  await page.waitForTimeout(150);
}

async function drawStroke(page, x1, y1, x2, y2) {
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move(x2, y2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

test.describe('Board overview — delete is owner-only and confirmed', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
  });

  test('the owner sees a Delete action on their own card only, and other-owned cards have none', async ({ page }) => {
    await seedBoards(page, [
      makeBoard({ id: 'mine', title: 'บอร์ดของฉัน' }),
      // A public board owned by someone else is visible in the overview but must not offer Delete.
      { ...makeBoard({ id: 'theirs', title: 'บอร์ดของคนอื่น', ownerId: 'emp-008' }), visibility: 'public' },
    ]);
    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('board-card-mine')).toBeVisible();
    await expect(page.getByTestId('board-card-theirs').first()).toBeVisible();

    // The card itself still opens for both boards; only the delete affordance is gated.
    await expect(page.getByTestId('board-card-delete-mine')).toBeVisible();
    await expect(page.getByTestId('board-card-delete-theirs')).toHaveCount(0);
  });

  test('cancel keeps the board, confirm removes exactly that board', async ({ page }) => {
    await seedBoards(page, [
      makeBoard({ id: 'one', title: 'บอร์ดหนึ่ง' }),
      makeBoard({ id: 'two', title: 'บอร์ดสอง' }),
    ]);
    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 15000 });

    await page.getByTestId('board-card-delete-one').click();
    await expect(page.getByTestId('boards-delete-modal')).toBeVisible();
    // The dialog names the board being deleted.
    await expect(page.getByTestId('boards-delete-text')).toContainText('บอร์ดหนึ่ง');
    await page.getByTestId('boards-delete-cancel').click();
    await expect(page.getByTestId('boards-delete-modal')).toHaveCount(0);
    expect((await readBoards(page)).map((b) => b.id)).toEqual(['one', 'two']);
    await expect(page.getByTestId('board-card-one')).toBeVisible();

    await page.getByTestId('board-card-delete-one').click();
    await page.getByTestId('boards-delete-confirm').click();
    await expect(page.getByTestId('boards-delete-modal')).toHaveCount(0);
    expect((await readBoards(page)).map((b) => b.id)).toEqual(['two']);
    await expect(page.getByTestId('board-card-one')).toHaveCount(0);
    await expect(page.getByTestId('board-card-two')).toBeVisible();
  });

  test('a direct URL to a private board owned by someone else is blocked behind not-found', async ({ page }) => {
    // Visibility rule (canViewBoard) applies to the canvas route too: someone else's private board is
    // not reachable at all — a stronger guarantee than the old "canvas opens but delete is disabled".
    await seedBoards(page, [makeBoard({ id: 'theirs', title: 'ของคนอื่น', ownerId: 'emp-008' })]);
    await page.goto(`${BASE}/boards/theirs`);
    await expect(page.getByTestId('board-not-found')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('board-canvas')).toHaveCount(0);
    // The blocked board must not leak its title, and storage stays untouched.
    await expect(page.locator('.board-not-found-card')).not.toContainText('ของคนอื่น');
    expect((await readBoards(page)).map((b) => b.id)).toEqual(['theirs']);
  });
});

test.describe('Pencil — free colour, numeric thickness, live preview, always armed', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [makeBoard({ id: 'pen', title: 'บอร์ดปากกา' })]);
    await page.goto(`${BASE}/boards/pen`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(300);
  });

  test('no "currently drawing" banner and no finish button; the tool stays armed', async ({ page }) => {
    await expect(page.getByTestId('board-draw-banner')).toHaveCount(0);
    await expect(page.getByTestId('pen-done')).toHaveCount(0);
    await expect(page.getByTestId('board-draw-banner-done')).toHaveCount(0);
    const vp = await page.locator('.board-viewport').boundingBox();
    await drawStroke(page, vp.x + 500, vp.y + 200, vp.x + 620, vp.y + 260);
    await drawStroke(page, vp.x + 680, vp.y + 200, vp.x + 800, vp.y + 260);
    // Still armed after two strokes, no re-activation.
    await expect(page.getByTitle('วาดมืออิสระ (P)').first()).toHaveClass(/board-dock-btn-active/);
    const strokes = (await readBoards(page))[0].items.filter((i) => i.type === 'drawing');
    expect(strokes.length).toBe(2);
  });

  test('an arbitrary colour and thickness apply to new strokes only', async ({ page }) => {
    const vp = await page.locator('.board-viewport').boundingBox();
    await drawStroke(page, vp.x + 500, vp.y + 200, vp.x + 620, vp.y + 260);

    // Drawing closed the flyout (by design), so reopen it before changing the settings.
    await expect(page.locator('.board-tool-flyout')).toHaveCount(0);
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(250);
    await pickColor(page, '#00c2a8');
    await page.getByTestId('pen-width-input').fill('14');
    await drawStroke(page, vp.x + 500, vp.y + 320, vp.x + 620, vp.y + 380);

    const strokes = (await readBoards(page))[0].items.filter((i) => i.type === 'drawing');
    expect(strokes).toHaveLength(2);
    // First stroke keeps the defaults it was drawn with.
    expect(strokes[0].strokeColor).toBe('#18181B');
    expect(strokes[0].strokeWidth).toBe(3.5);
    // Second stroke took the free colour and the numeric thickness.
    expect(strokes[1].strokeColor).toBe('#00c2a8');
    expect(strokes[1].strokeWidth).toBe(14);
  });

  test('the numeric thickness input clamps to the supported range', async ({ page }) => {
    const input = page.getByTestId('pen-width-input');
    await input.fill('999');
    await page.waitForTimeout(150);
    expect(Number(await input.inputValue())).toBe(40);
    await input.fill('-5');
    await page.waitForTimeout(150);
    expect(Number(await input.inputValue())).toBe(1);
  });

  test('the live preview reflects the chosen colour and width', async ({ page }) => {
    await pickColor(page, '#e11d48');
    await page.getByTestId('pen-width-input').fill('9');
    await page.waitForTimeout(250);
    await expect(page.getByTestId('pen-color-value')).toHaveText('#E11D48');
    await expect(page.getByTestId('pen-width-preview')).toContainText('9px');
  });
});

test.describe('Marker renders visibly differently from the ballpoint', () => {
  test('at the same nominal width the marker is broader, softer and more translucent', async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [makeBoard({ id: 'mk', title: 'บอร์ดปากกาเมจิก' })]);
    await page.goto(`${BASE}/boards/mk`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(300);

    await page.getByTestId('pen-width-input').fill('6');
    const vp = await page.locator('.board-viewport').boundingBox();

    await page.getByTestId('pen-style-pen').click();
    await drawStroke(page, vp.x + 500, vp.y + 200, vp.x + 760, vp.y + 250);
    // The stroke closed the flyout; reopen it to switch tips.
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(250);
    await page.getByTestId('pen-style-marker').click();
    await drawStroke(page, vp.x + 500, vp.y + 320, vp.x + 760, vp.y + 370);

    const rendered = await page.locator('.board-drawing svg path').evaluateAll((paths) =>
      paths.map((p) => ({
        width: Number(p.getAttribute('stroke-width')),
        opacity: p.getAttribute('stroke-opacity'),
        cap: p.getAttribute('stroke-linecap'),
      })));
    expect(rendered).toHaveLength(2);
    const [pen, marker] = rendered;
    expect(marker.width).toBeGreaterThan(pen.width);
    expect(Number(marker.opacity)).toBeLessThan(1);
    expect(pen.opacity).toBeNull();
    // A marker uses a flat cap so its ends read as a laid-down band rather than a round dot.
    expect(marker.cap).toBe('butt');
    expect(pen.cap).toBe('round');
  });
});

test.describe('Undo — Ctrl+Z and a visible control, scoped and typing-safe', () => {
  test('Ctrl+Z removes the most recent stroke, and the toolbar button does too', async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [makeBoard({ id: 'undo', title: 'บอร์ดเลิกทำ' })]);
    await page.goto(`${BASE}/boards/undo`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(300);

    const vp = await page.locator('.board-viewport').boundingBox();
    await drawStroke(page, vp.x + 500, vp.y + 200, vp.x + 620, vp.y + 260);
    await drawStroke(page, vp.x + 680, vp.y + 200, vp.x + 800, vp.y + 260);
    const count = () => page.locator('.board-drawing').count();
    expect(await count()).toBe(2);

    await expect(page.getByTestId('board-undo')).toBeEnabled();
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect(await count()).toBe(1);

    await page.getByTestId('board-undo').click();
    await page.waitForTimeout(400);
    expect(await count()).toBe(0);
    await expect(page.getByTestId('board-undo')).toBeDisabled();
  });

  test('Ctrl+Z while typing in a sticky does not touch the canvas', async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [makeBoard({ id: 'typing', title: 'บอร์ดพิมพ์', items: [sticky('A', 150, 150)] })]);
    await page.goto(`${BASE}/boards/typing`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(300);
    const vp = await page.locator('.board-viewport').boundingBox();
    await drawStroke(page, vp.x + 600, vp.y + 300, vp.x + 720, vp.y + 360);
    expect(await page.locator('.board-drawing').count()).toBe(1);

    // Focus the sticky text area: Ctrl+Z there is native text undo, not canvas undo.
    await page.locator('.board-sticky-textarea').first().click();
    await page.keyboard.type('พิมพ์ข้อความ');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    expect(await page.locator('.board-drawing').count()).toBe(1);
  });
});

test.describe('Spacebar hold is a temporary pan that restores the previous tool', () => {
  test('holding Space pans, releasing returns to the prior tool, and typing is unaffected', async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [makeBoard({ id: 'space', title: 'บอร์ดแป้น', items: [sticky('A', 200, 200)] })]);
    await page.goto(`${BASE}/boards/space`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(400);

    // Use the pencil as the "previous tool": it is a persistent tool mode, not a menu, so the Space
    // round-trip must leave it armed exactly as it was.
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(300);
    await expect(page.getByTitle('วาดมืออิสระ (P)').first()).toHaveClass(/board-dock-btn-active/);

    const transform = () => page.evaluate(() => document.querySelector('.board-world').style.transform);
    const before = await transform();

    await page.keyboard.down(' ');
    await page.waitForTimeout(150);
    // While Space is held the whole surface is the hand tool.
    await expect(page.locator('.board-viewport')).toHaveClass(/board-viewport-space-pan/);
    await page.mouse.move(800, 500);
    await page.mouse.down();
    await page.mouse.move(660, 430, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    expect(await transform()).not.toBe(before);
    // Panning must not have drawn a stroke.
    expect(await page.locator('.board-drawing').count()).toBe(0);

    await page.keyboard.up(' ');
    await page.waitForTimeout(250);
    await expect(page.locator('.board-viewport')).not.toHaveClass(/board-viewport-space-pan/);
    // The previously chosen tool is restored — Space did not switch tools permanently.
    await expect(page.getByTitle('วาดมืออิสระ (P)').first()).toHaveClass(/board-dock-btn-active/);

    // Typing in a text area with Space held must insert a space, not pan.
    await page.getByTitle('โพสต์อิท (S)').first().click();
    await page.getByTitle('Yellow').first().click();
    await page.waitForTimeout(400);
    const textarea = page.locator('.board-sticky-textarea').first();
    await textarea.click();
    const t0 = await transform();
    await page.keyboard.down(' ');
    await page.keyboard.type('x');
    await page.keyboard.up(' ');
    await page.waitForTimeout(200);
    expect(await transform()).toBe(t0);
    // A real space was inserted into the text (no keyboard shortcut stole it), and panning did not move.
    expect(await textarea.inputValue()).toBe('A x');
  });
});

test.describe('Selection — a plain click selects exactly one object', () => {
  test('clicking one object then another never leaves two selected, and only Shift adds', async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [makeBoard({ id: 'sel', title: 'บอร์ดเลือก', items: [sticky('A', 150, 150), sticky('B', 600, 150)] })]);
    await page.goto(`${BASE}/boards/sel`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(400);

    const selected = () => page.evaluate(() =>
      Array.from(document.querySelectorAll('.board-canvas-item.selected')).map((e) => e.getAttribute('data-obj-id')));

    const a = await page.locator('[data-obj-id="A"]').boundingBox();
    await page.mouse.click(a.x + 40, a.y + 16);
    await page.waitForTimeout(250);
    expect(await selected()).toEqual(['A']);

    const b = await page.locator('[data-obj-id="B"]').boundingBox();
    await page.mouse.click(b.x + 40, b.y + 16);
    await page.waitForTimeout(250);
    expect(await selected()).toEqual(['B']);
    await expect(page.getByTestId('board-selection-count')).toHaveText('1 รายการที่เลือก');

    // A plain marquee replaces the selection rather than adding to it.
    await page.mouse.move(b.x - 40, b.y - 40);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width + 40, b.y + b.height + 40, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(await selected()).toEqual(['B']);
  });
});

test.describe('Shape picker is icon-only with accessible names', () => {
  test('each shape button has no visible caption but a real accessible name', async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [makeBoard({ id: 'shapes', title: 'บอร์ดรูปทรง' })]);
    await page.goto(`${BASE}/boards/shapes`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    await page.getByTitle('รูปทรงและลูกศรเชื่อม').first().click();
    await page.waitForTimeout(300);
    // The picker now carries the full flowchart library (18 shapes) plus 9 line/arrow tools.
    await expect(page.locator('.board-shape-btn')).toHaveCount(18);
    await expect(page.locator('.board-connector-btn')).toHaveCount(9);

    // Icon-only: the button carries the label, the visible content is the icon.
    const rect = page.getByRole('button', { name: 'กระบวนการ (สี่เหลี่ยม)', exact: true });
    await expect(rect).toBeVisible();
    await expect(rect).toHaveAttribute('title', 'กระบวนการ (สี่เหลี่ยม)');

    // The library is spacious but still compact enough to fit several rows in the panel.
    const boxes = await page.locator('.board-shape-btn').evaluateAll((els) => els.map((e) => {
      const r = e.getBoundingClientRect();
      return { w: r.width, h: r.height };
    }));
    for (const b of boxes) expect(b.h).toBeLessThan(60);
  });
});