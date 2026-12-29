// frontend/tests/boards-create-from-project.spec.js — Create a Board directly from a Project (Phase 2 Step 4).
//
// Covers the `/boards?project=<id>&create=1` intent: the Overview opens its existing create modal, the
// project arrives preselected and locked (with an explicit "เปลี่ยน" escape hatch), the saved board points
// at the right projectId, creation lands on the new board route, plain standalone creation still works,
// and an unresolvable id in the deep link is never silently attached to the new board.
//
// Seeding note: boards are read/written through the module's own localStorage key (mecha.boards.v1).
// That is test setup, not mock data — src/data is untouched.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

// From src/data/mockData.js: 1 and 3 are public; 6 is a private Section project emp-001 cannot see.
const PROJECT_1_NAME = 'แดชบอร์ดสถานะสายการผลิต';
const PROJECT_3_NAME = 'รายงานผลการฝึกงาน Mecha';
const OUT_OF_SCOPE_PROJECT_NAME = 'ปรับปรุงตู้ควบคุมสายพาน'; // project 6

async function seedBoards(page, boards = []) {
  // addInitScript runs on *every* navigation, so guard with a marker: without it, each later page.goto
  // would silently rewrite the stored boards and undo relationship changes the test just made.
  await page.addInitScript(([key, payload]) => {
    if (window.localStorage.getItem('__mecha_test_seeded__')) return;
    window.localStorage.setItem(key, JSON.stringify(payload));
    window.localStorage.setItem('__mecha_test_seeded__', '1');
  }, [STORAGE_KEY, boards]);
}

async function readBoards(page) {
  return page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) || '[]'), STORAGE_KEY);
}

async function openWorkspace(page) {
  await page.goto(`${BASE}/projects/1`);
  await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });
}

test.describe('Create a board from a Project', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
    await seedBoards(page);
  });

  test('the Project Overview create action opens the Create Board modal', async ({ page }) => {
    await openWorkspace(page);

    await page.getByTestId('project-boards-create').click();

    // modal เปิดในหน้าโปรเจกต์เลย ไม่ย้ายไปหน้ารวมบอร์ด
    await expect(page).toHaveURL(new RegExp(`${BASE}/projects/1$`));
    await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('boards-create-title')).toBeVisible();
  });

  test('the current project is preselected and locked', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });

    // Locked: the name is shown and the free-choice <select> is not rendered.
    const locked = page.getByTestId('boards-create-project-locked');
    await expect(locked).toBeVisible();
    await expect(locked).toContainText(PROJECT_1_NAME);
    await expect(page.getByTestId('boards-create-project')).toHaveCount(0);
    await expect(page.getByTestId('boards-create-stale-project')).toHaveCount(0);
  });

  test('the "เปลี่ยน" option unlocks project choice', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });

    await page.getByTestId('boards-create-project-change').click();

    const select = page.getByTestId('boards-create-project');
    await expect(select).toBeVisible();
    await expect(select).toHaveValue('1');

    await select.selectOption('3');
    await expect(select).toHaveValue('3');
  });

  test('saving links the new board to the project and opens its route', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });

    await page.getByTestId('boards-create-title').fill('Board from project 1');
    await page.getByTestId('boards-create-submit').click();

    // Lands on the newly created board route.
    await expect(page).toHaveURL(new RegExp(`${BASE}/boards/[^/?]+$`), { timeout: 15000 });
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    const boards = await readBoards(page);
    const created = boards.find((b) => b.title === 'Board from project 1');
    expect(created).toBeTruthy();
    expect(created.projectId).toBe('1');
    expect(boards.filter((b) => b.title === 'Board from project 1')).toHaveLength(1);

    // The canvas pill agrees with the saved relationship, resolved to a real project name.
    const pill = page.getByTestId('board-project-pill');
    await expect(pill).toHaveAttribute('data-project-state', 'linked');
    await expect(pill).toHaveText(PROJECT_1_NAME);
  });

  test('choosing another project while unlocked saves that project instead', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });

    await page.getByTestId('boards-create-project-change').click();
    await page.getByTestId('boards-create-project').selectOption('3');
    await page.getByTestId('boards-create-title').fill('Board moved to project 3');
    await page.getByTestId('boards-create-submit').click();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    const created = (await readBoards(page)).find((b) => b.title === 'Board moved to project 3');
    expect(created.projectId).toBe('3');
    await expect(page.getByTestId('board-project-pill')).toHaveText(PROJECT_3_NAME);
  });

  test('standalone board creation still works', async ({ page }) => {
    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });

    await page.getByTestId('boards-create-open').click();
    await expect(page.getByTestId('boards-create-modal')).toBeVisible();
    // No deep-link intent: free choice, defaulting to "not linked".
    await expect(page.getByTestId('boards-create-project')).toHaveValue('');
    await page.getByTestId('boards-create-title').fill('Plain standalone board');
    await page.getByTestId('boards-create-submit').click();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    const created = (await readBoards(page)).find((b) => b.title === 'Plain standalone board');
    expect(created.projectId).toBe('');
    await expect(page.getByTestId('board-project-pill')).toHaveAttribute('data-project-state', 'none');
  });

  test('an unknown project deep link cannot silently create a mis-linked board', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=999&create=1`);
    await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });

    // Unresolvable: nothing is preselected, nothing is locked, and the reason is stated.
    await expect(page.getByTestId('boards-create-project-locked')).toHaveCount(0);
    await expect(page.getByTestId('boards-create-project')).toHaveValue('');
    await expect(page.getByTestId('boards-create-stale-project')).toBeVisible();

    await page.getByTestId('boards-create-title').fill('Board from broken link');
    await page.getByTestId('boards-create-submit').click();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    const created = (await readBoards(page)).find((b) => b.title === 'Board from broken link');
    // The bogus id must not be attached; the board becomes standalone instead.
    expect(created.projectId).toBe('');
    await expect(page.getByTestId('board-project-pill')).toHaveAttribute('data-project-state', 'none');
  });

  test('an inaccessible project deep link leaks neither its id nor its name', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=6&create=1`);
    await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });

    await expect(page.getByTestId('boards-create-project')).toHaveValue('');
    await expect(page.getByTestId('boards-create-stale-project')).toBeVisible();
    await expect(page.getByText(OUT_OF_SCOPE_PROJECT_NAME)).toHaveCount(0);

    await page.getByTestId('boards-create-title').fill('Board from scoped link');
    await page.getByTestId('boards-create-submit').click();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    const created = (await readBoards(page)).find((b) => b.title === 'Board from scoped link');
    expect(created.projectId).toBe('');
  });

  test('the create modal opens once and creates one board only', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });

    // React StrictMode double-invokes effects in development; the modal must still be a single instance.
    await expect(page.locator('[data-testid="boards-create-modal"]')).toHaveCount(1);

    await page.getByTestId('boards-create-title').fill('Single create board');
    await page.getByTestId('boards-create-submit').click();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    const boards = await readBoards(page);
    expect(boards.filter((b) => b.title === 'Single create board')).toHaveLength(1);
  });
});
