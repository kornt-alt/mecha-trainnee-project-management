// frontend/tests/boards-canvas-exit-pencil.spec.js — Canvas路由/Exit/Delete + continuous pencil.
//
// Covers the reported defects with real browser interaction (no CSS inspection):
//   · invalid or unknown board ids show a Board Not Found state and never touch storage
//   · the canvas fills the viewport with no horizontal overflow at 1280 / 768 / 390
//   · Exit returns to the right context from all three entry points
//   · Delete asks for confirmation and lands somewhere sensible, removing only that board
//   · the pencil stays armed for many strokes, and colour / tip / thickness apply per stroke
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

function makeBoard({ id, title, projectId = '1', items = [] }) {
  return {
    id,
    title,
    visibility: 'private',
    projectId,
    ownerId: 'emp-001',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    collaborators: [],
    comments: [],
    groups: [],
    items,
    connectors: [],
    viewport: { panX: 0, panY: 0, scale: 1 },
  };
}

async function seedBoards(page, boards) {
  await page.addInitScript(([key, payload]) => {
    window.localStorage.setItem(key, JSON.stringify(payload));
  }, [STORAGE_KEY, boards]);
}

const readBoards = (page) => page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) || '[]'), STORAGE_KEY);
const drawings = async (page) => (await readBoards(page))[0].items.filter((i) => i.type === 'drawing');

// Draws a stroke with real mouse moves, the way a user does — never a synthetic event.
async function drawStroke(page, x1, y1, x2, y2) {
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move(x2, y2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

// The free colour picker is a native <input type="color">. A React-aware synthetic input is needed:
// assigning `el.value` directly is swallowed by React's value tracker.
async function pickColor(page, hex) {
  await page.getByTestId('pen-color-picker').evaluate((el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, hex);
  await page.waitForTimeout(150);
}

test.describe('Board canvas — invalid ids and not-found state', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [makeBoard({ id: 'keep-me', title: 'บอร์ดที่ต้องไม่หาย', projectId: '1' })]);
  });

  for (const badId of ['ghost', 'undefined', 'null']) {
    test(`/boards/${badId} shows Board Not Found and never rewrites storage`, async ({ page }) => {
      const seeded = [makeBoard({ id: 'keep-me', title: 'บอร์ดที่ต้องไม่หาย', projectId: '1' })];
      await page.goto(`${BASE}/boards/${badId}`);
      await expect(page.getByTestId('board-not-found')).toBeVisible({ timeout: 15000 });
      await expect(page.locator('.board-not-found-title')).toHaveText('ไม่พบบอร์ดนี้');
      // A canvas must not render for a board that does not exist.
      await expect(page.getByTestId('board-canvas')).toHaveCount(0);
      expect(await readBoards(page)).toEqual(seeded);

      // And the state offers a way out.
      await page.getByTestId('board-not-found-back').click();
      await expect(page).toHaveURL(/\/boards$/, { timeout: 10000 });
      await expect(page.getByTestId('boards-page')).toBeVisible();
      // The stored board is still there — a stale link never destroys data.
      await expect(page.getByTestId('board-card-keep-me')).toBeVisible();
      expect(await readBoards(page)).toEqual(seeded);
    });
  }

  test('a stored board with an unusable id is listed but not linkable', async ({ page }) => {
    await seedBoards(page, [
      makeBoard({ id: 'good', title: 'บอร์ดปกติ' }),
      makeBoard({ id: '', title: 'บอร์ด broken id' }),
    ]);
    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('board-card-good')).toBeVisible();
    // No link may point at /boards/undefined — the broken card is inert instead.
    await expect(page.getByTestId('board-card-invalid')).toBeDisabled();
    const hrefs = await page.locator('a[href*="/boards/"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    for (const href of hrefs) expect(href).not.toMatch(/\/boards\/(undefined|null)?$/);
  });
});

test.describe('Board canvas — viewport fit', () => {
  for (const vp of [{ width: 1280, height: 720 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    test(`no horizontal overflow at ${vp.width}px`, async ({ page }) => {
      await loginAs(page);
      await seedBoards(page, [makeBoard({ id: 'fit-board', title: 'บอร์ดทดสอบ' })]);
      await page.setViewportSize(vp);
      await page.goto(`${BASE}/boards/fit-board`);
      await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
      await page.waitForTimeout(400);

      const m = await page.evaluate(() => {
        const shell = document.querySelector('.board-canvas-shell').getBoundingClientRect();
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          shellLeft: shell.left,
          shellRight: shell.right,
        };
      });
      expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth + 1);
      // The canvas must span the whole width — neither overflowing nor leaving a gap.
      expect(Math.round(m.shellLeft)).toBe(0);
      expect(Math.round(m.shellRight)).toBe(vp.width);
    });
  }
});

test.describe('Board canvas — Exit navigation', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [
      makeBoard({ id: 'linked', title: 'บอร์ดผูกโปรเจกต์', projectId: '1' }),
      makeBoard({ id: 'loose', title: 'บอร์ดเดี่ยว', projectId: '' }),
    ]);
  });

  test('entered from a Project Workspace exits back to that project', async ({ page }) => {
    await page.goto(`${BASE}/projects/1`);
    await page.getByTestId('project-boards-panel').waitFor();
    await page.getByTestId('project-board-link-linked').click();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('board-exit')).toBeVisible();

    await page.getByTestId('board-exit').click();
    await expect(page).toHaveURL(/\/projects\/1$/, { timeout: 10000 });
  });

  test('entered from the Boards Overview exits back to the overview, filters kept', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('board-card-linked').click();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    await page.getByTestId('board-exit').click();
    await expect(page).toHaveURL(/\/boards\?project=1$/, { timeout: 10000 });
    await expect(page.getByTestId('boards-page')).toBeVisible();
  });

  test('opened by direct URL exits to a safe destination, never a dead end', async ({ page }) => {
    // Project-linked board → its project workspace.
    await page.goto(`${BASE}/boards/linked`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('board-exit').click();
    await expect(page).toHaveURL(/\/projects\/1$/, { timeout: 10000 });

    // Standalone board → the overview.
    await page.goto(`${BASE}/boards/loose`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('board-exit').click();
    await expect(page).toHaveURL(/\/boards$/, { timeout: 10000 });
    await expect(page.getByTestId('boards-page')).toBeVisible();
  });

  test('the exit control labels where it will go', async ({ page }) => {
    await page.goto(`${BASE}/boards/linked`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('board-exit')).toHaveAttribute('title', /แดชบอร์ดสถานะสายการผลิต/);

    await page.goto(`${BASE}/boards/loose`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('board-exit')).toHaveAttribute('title', /รวมบอร์ด/);
  });

  test('leaving the canvas restores the app chrome', async ({ page }) => {
    await page.goto(`${BASE}/boards/linked`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('board-exit').click();
    await page.waitForTimeout(600);
    const chrome = await page.evaluate(() => ({
      canvasMode: document.documentElement.classList.contains('board-canvas-mode'),
      header: getComputedStyle(document.querySelector('.app-header')).display,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(chrome.canvasMode).toBe(false);
    expect(chrome.header).not.toBe('none');
    expect(chrome.overflowX).toBeLessThanOrEqual(1);
  });
});

test.describe('Board canvas — Delete board', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [
      makeBoard({ id: 'doomed', title: 'บอร์ดที่จะลบ', projectId: '1' }),
      makeBoard({ id: 'survivor', title: 'บอร์ดที่ต้องอยู่', projectId: '1' }),
    ]);
  });

  test('cancelling the confirmation deletes nothing', async ({ page }) => {
    await page.goto(`${BASE}/boards/doomed`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('board-delete-btn').click();
    await expect(page.getByTestId('board-delete-modal')).toBeVisible();

    await page.getByTestId('board-delete-cancel').click();
    await expect(page.getByTestId('board-delete-modal')).toHaveCount(0);
    await expect(page).toHaveURL(/\/boards\/doomed$/);
    expect((await readBoards(page)).map((b) => b.id)).toEqual(['doomed', 'survivor']);
  });

  test('confirming deletes only that board and lands in the project context', async ({ page }) => {
    await page.goto(`${BASE}/projects/1`);
    await page.getByTestId('project-boards-panel').waitFor();
    await page.getByTestId('project-board-link-doomed').click();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    await page.getByTestId('board-delete-btn').click();
    await expect(page.getByTestId('board-delete-modal')).toBeVisible();
    await expect(page.getByTestId('board-delete-text')).toContainText('บอร์ดที่จะลบ');
    await page.getByTestId('board-delete-confirm').click();

    await expect(page).toHaveURL(/\/projects\/1$/, { timeout: 10000 });
    expect((await readBoards(page)).map((b) => b.id)).toEqual(['survivor']);
    // The workspace panel reflects the deletion without a manual reload.
    await expect(page.getByTestId('project-boards-count')).toHaveText('1 บอร์ด');
    await expect(page.getByTestId('project-board-link-doomed')).toHaveCount(0);
    await expect(page.getByTestId('project-board-link-survivor')).toBeVisible();
  });

  test('deleting a standalone board returns to the overview', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'standalone', title: 'บอร์ดเดี่ยว', projectId: '' })]);
    await page.goto(`${BASE}/boards/standalone`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('board-delete-btn').click();
    await page.getByTestId('board-delete-confirm').click();
    await expect(page).toHaveURL(/\/boards$/, { timeout: 10000 });
    expect(await readBoards(page)).toEqual([]);
  });
});

test.describe('Pencil — continuous multi-stroke drawing with per-stroke settings', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page);
    await seedBoards(page, [makeBoard({ id: 'pen-board', title: 'บอร์ดวาดเขียน', projectId: '1' })]);
    await page.goto(`${BASE}/boards/pen-board`);
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(400);
  });

  test('one activation draws many strokes, and each keeps its own colour/tip/width', async ({ page }) => {
    // Pencil activates immediately on tool selection; no "working" banner exists any more.
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await expect(page.getByTitle('วาดมืออิสระ (P)').first()).toHaveClass(/board-dock-btn-active/);

    const vp = await page.locator('.board-viewport').boundingBox();
    await drawStroke(page, vp.x + 450, vp.y + 260, vp.x + 560, vp.y + 330);
    await drawStroke(page, vp.x + 600, vp.y + 260, vp.x + 700, vp.y + 340);
    await drawStroke(page, vp.x + 740, vp.y + 260, vp.x + 820, vp.y + 350);

    // Still armed: three strokes, no re-activation and no status banner.
    await expect(page.getByTitle('วาดมืออิสระ (P)').first()).toHaveClass(/board-dock-btn-active/);
    expect((await drawings(page)).length).toBeGreaterThanOrEqual(3);

    // Change to an arbitrary colour, then draw. The previous strokes closed the flyout, so reopen it.
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(250);
    await pickColor(page, '#2563EB');
    await drawStroke(page, vp.x + 450, vp.y + 430, vp.x + 560, vp.y + 490);

    // Change tip and thickness via the numeric input, then draw (reopen the flyout first).
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(250);
    await page.getByTestId('pen-style-pencil').click();
    await page.getByTestId('pen-width-input').fill('10');
    await drawStroke(page, vp.x + 620, vp.y + 430, vp.x + 740, vp.y + 500);

    const strokes = await drawings(page);
    expect(strokes.length).toBeGreaterThanOrEqual(5);

    // The first three keep the defaults even though settings changed afterwards.
    for (const stroke of strokes.slice(0, 3)) {
      expect(stroke.strokeColor).toBe('#18181B');
      expect(stroke.strokeStyle).toBe('pen');
      expect(stroke.strokeWidth).toBe(3.5);
    }
    // The 4th took the colour change only.
    expect(strokes[3].strokeColor).toBe('#2563eb');
    expect(strokes[3].strokeStyle).toBe('pen');
    // The 5th took colour + tip + thickness.
    expect(strokes[4].strokeStyle).toBe('pencil');
    expect(strokes[4].strokeWidth).toBe(10);

    // Rendering honours each stroke's own values: the dashed tip is the only one with a dash pattern.
    const dashes = await page.locator('.board-drawing svg path').evaluateAll((paths) => paths.map((p) => p.getAttribute('stroke-dasharray')));
    expect(dashes.filter((d) => d)).toHaveLength(1);
    // The dash scales with the 10px stroke instead of staying a hairline pattern that reads as solid.
    const [dashLen, gapLen] = dashes.find((d) => d).split(' ').map(Number);
    expect(gapLen).toBeGreaterThanOrEqual(10);
  });

  test('switching tools stops drawing, and existing strokes stay selectable', async ({ page }) => {
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    const vp = await page.locator('.board-viewport').boundingBox();
    await drawStroke(page, vp.x + 450, vp.y + 260, vp.x + 560, vp.y + 330);
    const afterDraw = (await drawings(page)).length;

    // Escape leaves the pencil (like choosing another tool), and the flyout closes.
    await page.keyboard.press('Escape');
    await expect(page.getByTitle('วาดมืออิสระ (P)').first()).not.toHaveClass(/board-dock-btn-active/);

    // A drag with the select tool must not create another stroke.
    await drawStroke(page, vp.x + 700, vp.y + 400, vp.x + 800, vp.y + 470);
    expect((await drawings(page)).length).toBe(afterDraw);

    // The existing stroke can still be picked up by the select tool.
    const box = await page.locator('.board-drawing').first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 20, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);

    const movedBox = await page.locator('.board-drawing').first().boundingBox();
    expect(Math.round(movedBox.x - box.x)).toBeGreaterThan(30);
    expect((await drawings(page)).length).toBe(afterDraw);
  });

  test('the pencil flyout closes when drawing starts and can be reopened for settings', async ({ page }) => {
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    const vp = await page.locator('.board-viewport').boundingBox();
    await expect(page.getByTestId('pen-hint')).toBeVisible();

    // Starting a stroke closes the settings panel (so it cannot block the canvas) but the pencil stays
    // armed, with no "currently drawing" banner.
    await drawStroke(page, vp.x + 450, vp.y + 600, vp.x + 560, vp.y + 660);
    await expect(page.locator('.board-tool-flyout')).toHaveCount(0);
    await expect(page.getByTestId('board-draw-banner')).toHaveCount(0);
    await expect(page.getByTitle('วาดมืออิสระ (P)').first()).toHaveClass(/board-dock-btn-active/);

    // Settings are one click away again.
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(250);
    await pickColor(page, '#059669');
    await expect(page.getByTestId('pen-color-value')).toHaveText('#059669');
    await expect(page.getByTestId('pen-color-picker')).toHaveValue('#059669');
  });

  test('every pen control is genuinely clickable, not just present', async ({ page }) => {
    await page.getByTitle('วาดมืออิสระ (P)').first().click();
    await page.waitForTimeout(300);

    // The flyout used to be rendered inside the 56px tool dock, which clipped it: the controls were in
    // the DOM but real clicks fell through to the canvas. Assert the hit target at each centre point.
    for (const id of ['pen-color-picker', 'pen-style-marker', 'pen-width-down', 'pen-width-input', 'pen-width-up']) {
      const locator = page.getByTestId(id);
      await expect(locator).toBeVisible();
      const box = await locator.boundingBox();
      const hitClass = await page.evaluate(([x, y]) => {
        const el = document.elementFromPoint(x, y);
        return el ? String(el.className || el.tagName) : 'none';
      }, [box.x + box.width / 2, box.y + box.height / 2]);
      expect(hitClass).not.toBe('board-world');
      expect(hitClass).not.toBe('board-canvas-shell');
    }

    // And the clicks really take effect.
    await page.getByTestId('pen-style-marker').click();
    await expect(page.getByTestId('pen-style-marker')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('pen-width-up').click();
    await expect(page.getByTestId('pen-width-input')).toHaveValue('4');
    // No "Finish drawing" button remains — the tool is armed until another tool is chosen.
    await expect(page.getByTestId('pen-done')).toHaveCount(0);
    await expect(page.getByTestId('board-draw-banner-done')).toHaveCount(0);
  });
});
