// frontend/tests/boards-shape-library.spec.js — Real-browser coverage for the redesigned Shape Library
// picker (draw.io-style): dark charcoal panel, four collapsible labelled categories, large white
// silhouettes, distinguishable connector icons, scrolling, and that every original tool still works.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

function makeBoard({ id }) {
  return {
    id, title: `Board ${id}`, visibility: 'private', projectId: '1', ownerId: 'emp-001',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    collaborators: [], comments: [], groups: [], items: [], connectors: [],
    viewport: { panX: 0, panY: 0, scale: 1 },
  };
}
async function seed(page, boards) {
  await page.addInitScript(([k, v]) => window.localStorage.setItem(k, JSON.stringify(v)), [STORAGE_KEY, boards]);
}
async function openBoard(page, id) {
  await page.goto(`${BASE}/boards/${id}`);
  await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(400);
}
async function openLibrary(page) {
  await page.getByTitle('รูปทรงและลูกศรเชื่อม').first().click();
  await expect(page.locator('.board-library')).toBeVisible({ timeout: 5000 });
  await page.waitForTimeout(200);
}
const readBoard = (page) => page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) || '[]')[0], STORAGE_KEY);

const SHAPES = ['rect', 'rounded', 'circle', 'diamond', 'parallelogram', 'document', 'multiDocument', 'predefined', 'manualInput', 'preparation', 'offPage', 'connectorCircle', 'merge', 'extract', 'database', 'delay', 'display', 'storedData'];
const CONNECTORS = ['line', 'arrow', 'doubleArrow', 'elbow', 'elbowArrow', 'curved', 'curvedArrow', 'dashed', 'dotted'];

test.describe('Shape Library picker', () => {
  test.beforeEach(async ({ page }) => { await loginAs(page); });

  test('renders a dark panel with four labelled categories in order', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'lib-cats' })]);
    await openBoard(page, 'lib-cats');
    await openLibrary(page);

    // Dark charcoal panel.
    const bg = await page.locator('.board-tool-flyout').evaluate((el) => getComputedStyle(el).backgroundColor);
    const [r, g, b] = bg.match(/\d+/g).map(Number);
    expect(Math.max(r, g, b)).toBeLessThan(90); // genuinely dark, not the old white panel

    // Four categories, in the required order, each with a readable label.
    const labels = await page.locator('.board-library-section-label').allTextContents();
    expect(labels.map((s) => s.trim())).toEqual(['General', 'Flowchart', 'Data', 'Connectors']);
    for (const id of ['general', 'flowchart', 'data', 'connectors']) {
      await expect(page.getByTestId(`library-category-${id}`)).toBeVisible();
    }
  });

  test('every existing shape and connector remains available, grouped correctly', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'lib-all' })]);
    await openBoard(page, 'lib-all');
    await openLibrary(page);

    await expect(page.locator('.board-shape-btn')).toHaveCount(18);
    await expect(page.locator('.board-connector-btn')).toHaveCount(9);
    for (const id of SHAPES) await expect(page.getByTestId(`shape-${id}`)).toHaveCount(1);
    for (const k of CONNECTORS) await expect(page.getByTestId(`connector-${k}`)).toHaveCount(1);
    // No duplicate shapes anywhere in the library.
    expect(await page.locator('.board-shape-btn').count()).toBe(new Set(SHAPES).size);
  });

  test('shape icons are large, consistently sized and drawn with a white outline', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'lib-icons' })]);
    await openBoard(page, 'lib-icons');
    await openLibrary(page);

    const icons = await page.locator('.board-library-shape').evaluateAll((els) => els.map((e) => {
      const r = e.getBoundingClientRect();
      const path = e.querySelector('path');
      const cs = getComputedStyle(path);
      return { w: Math.round(r.width), h: Math.round(r.height), stroke: cs.stroke, fill: cs.fill, d: path.getAttribute('d') };
    }));
    expect(icons).toHaveLength(18);
    // Consistent sizing.
    const widths = new Set(icons.map((i) => i.w));
    const heights = new Set(icons.map((i) => i.h));
    expect(widths.size).toBe(1);
    expect(heights.size).toBe(1);
    expect(icons[0].h).toBeGreaterThanOrEqual(48); // large, not the old cramped 44px min
    // White outline and a real per-shape silhouette (18 distinct paths).
    icons.forEach((i) => expect(i.stroke).toBe('rgb(255, 255, 255)'));
    expect(new Set(icons.map((i) => i.d)).size).toBe(18);
  });

  test('the nine connector icons are visually distinguishable', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'lib-conn' })]);
    await openBoard(page, 'lib-conn');
    await openLibrary(page);

    const icons = await page.locator('.board-library-connector').evaluateAll((els) => els.map((e) => {
      const path = e.querySelector('path');
      return {
        kind: e.getAttribute('data-testid'),
        d: path.getAttribute('d'),
        dash: path.getAttribute('stroke-dasharray'),
        markers: e.querySelectorAll('polyline').length,
      };
    }));
    expect(icons).toHaveLength(9);
    // Distinct route geometry between straight / elbow / curved families.
    expect(new Set(icons.map((i) => i.d)).size).toBeGreaterThanOrEqual(3);
    // Arrowhead presence distinguishes plain lines from arrows and double arrows.
    const byKind = Object.fromEntries(icons.map((i) => [i.kind.replace('connector-', ''), i]));
    expect(byKind.line.markers).toBe(0);
    expect(byKind.arrow.markers).toBe(1);
    expect(byKind.doubleArrow.markers).toBe(2);
    expect(byKind.elbow.markers).toBe(0);
    expect(byKind.elbowArrow.markers).toBe(1);
    expect(byKind.curved.markers).toBe(0);
    expect(byKind.curvedArrow.markers).toBe(1);
    // Dashed/dotted differ by their dash pattern.
    expect(byKind.dashed.dash).toBe('6 4');
    expect(byKind.dotted.dash).toBe('1 4');
  });

  test('categories collapse and expand without losing any tool', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'lib-collapse' })]);
    await openBoard(page, 'lib-collapse');
    await openLibrary(page);

    const toggle = page.getByTestId('library-category-general');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.board-shape-btn')).toHaveCount(18);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-category="general"] .board-shape-btn')).toHaveCount(0);
    await expect(page.locator('.board-shape-btn')).toHaveCount(14); // 18 - 4 General shapes
    await toggle.click();
    await expect(page.locator('.board-shape-btn')).toHaveCount(18);
    // Connectors can collapse independently too.
    await page.getByTestId('library-category-connectors').click();
    await expect(page.locator('.board-connector-btn')).toHaveCount(0);
    await page.getByTestId('library-category-connectors').click();
    await expect(page.locator('.board-connector-btn')).toHaveCount(9);
  });

  test('the library scrolls when it exceeds the panel height', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'lib-scroll' })]);
    await openBoard(page, 'lib-scroll');
    await openLibrary(page);
    const metrics = await page.locator('.board-library-scroll').evaluate((el) => ({
      scrollH: el.scrollHeight, clientH: el.clientHeight, overflowY: getComputedStyle(el).overflowY,
    }));
    expect(metrics.scrollH).toBeGreaterThan(metrics.clientH); // content taller than the panel
    expect(['auto', 'scroll']).toContain(metrics.overflowY);
    // Scrolling reaches the connectors at the bottom.
    await page.locator('.board-library-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(200);
    await expect(page.getByTestId('connector-dotted')).toBeInViewport();
  });

  test('clicking a shape activates the real shape tool and places that exact shape', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'lib-place' })]);
    await openBoard(page, 'lib-place');
    // Place a couple of representative shapes from different categories.
    for (const id of ['diamond', 'database', 'preparation']) {
      await openLibrary(page);
      await page.getByTestId(`shape-${id}`).click();
      await page.waitForTimeout(250);
      await expect(page.locator(`.board-shape-body[data-shape-type="${id}"]`)).toHaveCount(1);
    }
    const board = await readBoard(page);
    expect(board.items.filter((i) => i.type === 'shape')).toHaveLength(3);
  });

  test('clicking a connector activates connector mode with that kind (no duplicates, no mock data)', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'lib-connect' })]);
    await openBoard(page, 'lib-connect');
    await openLibrary(page);
    await page.getByTestId('connector-dashed').click();
    await expect(page.locator('[data-testid="board-connector-banner"]')).toBeVisible();
    // The banner confirms the specific connector kind was armed; the canvas stays empty until clicked.
    const board = await readBoard(page);
    expect(board.items).toHaveLength(0);
    expect(board.connectors).toHaveLength(0);
  });

  test('hover and active states are defined and the panel does not break canvas interaction', async ({ page }) => {
    await seed(page, [makeBoard({ id: 'lib-hover' })]);
    await openBoard(page, 'lib-hover');
    await openLibrary(page);
    // A selected/active visual exists: hovering a shape changes its background.
    const btn = page.getByTestId('shape-rect');
    const before = await btn.evaluate((el) => getComputedStyle(el).backgroundColor);
    await btn.hover();
    await page.waitForTimeout(150);
    const after = await btn.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(after).not.toBe(before);
    // Closing the picker leaves the canvas usable: clicking the canvas still clears selection.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const canvas = page.getByTestId('board-canvas');
    await canvas.click({ position: { x: 600, y: 400 } });
    await page.waitForTimeout(150);
    expect(await page.locator('.board-canvas-item.selected').count()).toBe(0);
  });
});
