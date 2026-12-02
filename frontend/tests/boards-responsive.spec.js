// frontend/tests/boards-responsive.spec.js — Viewport QA for the Boards × Projects integration (Phase 2 Step 5).
//
// Runs the integrated surfaces at desktop (1280×720), tablet (~768) and mobile (~390) and asserts real
// layout facts — no horizontal page overflow, controls visible and clickable, modals fitting the viewport.
// Screenshots are written to /tmp/mecha-step5-shots for visual evidence.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';
const SHOTS = '/tmp/mecha-step5-shots';

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
];

const LONG_TITLE = 'บอร์ดวางแผนการผลิตและตรวจสอบคุณภาพสายการประกอบชิ้นส่วนอิเล็กทรอนิกส์รอบที่สิบสอง';

function makeBoard({ id, title, projectId = '1', updatedAt = '2026-01-01T00:00:00.000Z' }) {
  return {
    id,
    title,
    visibility: 'private',
    projectId,
    ownerId: 'emp-001',
    createdAt: updatedAt,
    updatedAt,
    collaborators: [],
    comments: [],
    groups: [],
    items: [],
    connectors: [],
    viewport: { panX: 0, panY: 0, scale: 1 },
  };
}

async function seedBoards(page, boards) {
  await page.addInitScript(([key, payload]) => {
    if (window.localStorage.getItem('__mecha_test_seeded__')) return;
    window.localStorage.setItem(key, JSON.stringify(payload));
    window.localStorage.setItem('__mecha_test_seeded__', '1');
  }, [STORAGE_KEY, boards]);
}

const SEED = [
  makeBoard({ id: 'resp-long', title: LONG_TITLE, updatedAt: '2026-01-03T00:00:00.000Z' }),
  makeBoard({ id: 'resp-short', title: 'บอร์ดสั้น', updatedAt: '2026-01-02T00:00:00.000Z' }),
  makeBoard({ id: 'resp-none', title: 'บอร์ดเดี่ยว', projectId: '', updatedAt: '2026-01-01T00:00:00.000Z' }),
];

// Anything wider than the viewport means a real overflow bug rather than a cosmetic nit.
async function pageOverflow(page) {
  return page.evaluate(() => {
    const el = document.documentElement;
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
  });
}

async function shot(page, viewport, surface) {
  await page.screenshot({ path: `${SHOTS}/${viewport}-${surface}.png`, fullPage: true });
}

for (const vp of VIEWPORTS) {
  test.describe(`Responsive QA — ${vp.name} (${vp.width}px)`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test.beforeEach(async ({ page }) => {
      await loginAs(page, 'emp-001');
      await seedBoards(page, SEED);
    });

    test('Project Workspace Boards panel fits without horizontal overflow', async ({ page }) => {
      await page.goto(`${BASE}/projects/1`);
      await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });
      await page.waitForTimeout(300);
      await shot(page, vp.name, 'workspace');

      await expect(page.getByTestId('project-boards-count')).toHaveText('2 บอร์ด');
      await expect(page.getByTestId('project-boards-create')).toBeVisible();
      await expect(page.getByRole('link', { name: 'เปิด Boards' })).toBeVisible();

      // A very long board title must wrap or ellipsize inside the panel, not widen the page.
      const panel = await page.getByTestId('project-boards-panel').evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth + 1);

      const doc = await pageOverflow(page);
      expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth + 1);
    });

    test('Boards Overview cards and project filter fit the viewport', async ({ page }) => {
      await page.goto(`${BASE}/boards`);
      await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(300);
      await shot(page, vp.name, 'overview');

      await expect(page.getByTestId('boards-project-filter')).toBeVisible();
      await expect(page.getByTestId('boards-search')).toBeVisible();
      await expect(page.getByTestId('board-card-resp-long')).toBeVisible();
      await expect(page.getByTestId('board-card-resp-none')).toBeVisible();

      // The long title must not push the card outside the viewport.
      const card = await page.getByTestId('board-card-resp-long').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right };
      });
      expect(card.left).toBeGreaterThanOrEqual(-1);
      expect(card.right).toBeLessThanOrEqual(vp.width + 1);

      const doc = await pageOverflow(page);
      expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth + 1);
    });

    test('the Create Board modal fits and its project selector is usable', async ({ page }) => {
      await page.goto(`${BASE}/boards?project=1&create=1`);
      await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(300);
      await shot(page, vp.name, 'create-modal');

      const box = await page.locator('.boards-modal').first().boundingBox();
      expect(box.width).toBeLessThanOrEqual(vp.width + 1);
      expect(box.x).toBeGreaterThanOrEqual(-1);

      await expect(page.getByTestId('boards-create-title')).toBeVisible();
      await expect(page.getByTestId('boards-create-project-locked')).toBeVisible();

      // The unlocked selector must be reachable and usable at this width too.
      await page.getByTestId('boards-create-project-change').click();
      const select = page.getByTestId('boards-create-project');
      await expect(select).toBeVisible();
      const selectBox = await select.boundingBox();
      expect(selectBox.width).toBeLessThanOrEqual(vp.width + 1);
      await select.selectOption('3');
      await expect(select).toHaveValue('3');

      // And the submit button is inside the viewport.
      const submitBox = await page.getByTestId('boards-create-submit').boundingBox();
      expect(submitBox.x + submitBox.width).toBeLessThanOrEqual(vp.width + 1);
    });

    test('the canvas project-link modal fits and every option is reachable', async ({ page }) => {
      await page.goto(`${BASE}/boards/resp-long`);
      await expect(page.getByTestId('board-project-pill')).toBeVisible({ timeout: 15000 });
      await page.waitForTimeout(300);
      await shot(page, vp.name, 'canvas');

      // The link control itself must be on screen at this width — on a narrow phone the top-left
      // pill row used to overflow, leaving the project pill at x≈441 (outside a 390px viewport).
      const pillBox = await page.getByTestId('board-project-pill').boundingBox();
      expect(pillBox.x).toBeGreaterThanOrEqual(0);
      expect(pillBox.x + pillBox.width).toBeLessThanOrEqual(vp.width + 1);

      await page.getByTestId('board-project-pill').click();
      await expect(page.getByTestId('board-link-project')).toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(300);
      await shot(page, vp.name, 'link-modal');

      const box = await page.locator('.board-modal').first().boundingBox();
      expect(box.width).toBeLessThanOrEqual(vp.width + 1);
      expect(box.x).toBeGreaterThanOrEqual(-1);

      const selectBox = await page.getByTestId('board-link-project').boundingBox();
      expect(selectBox.width).toBeLessThanOrEqual(vp.width + 1);

      await page.getByTestId('board-link-project').selectOption('3');
      const saveBox = await page.getByRole('button', { name: /บันทึกลิงก์/ }).boundingBox();
      expect(saveBox.x + saveBox.width).toBeLessThanOrEqual(vp.width + 1);
    });

    test('unavailable and empty states render inside the viewport', async ({ page }) => {
      await page.goto(`${BASE}/boards?project=999`);
      await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
      await page.waitForTimeout(300);
      await shot(page, vp.name, 'unavailable-filter');

      const select = page.getByTestId('boards-project-filter');
      await expect(select).toHaveValue('999');
      const label = await select.evaluate((el) => (el.options[el.selectedIndex]?.textContent || '').trim());
      expect(label).toContain('โปรเจกต์ไม่พร้อมใช้งาน');

      const doc = await pageOverflow(page);
      expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth + 1);
    });
  });
}
