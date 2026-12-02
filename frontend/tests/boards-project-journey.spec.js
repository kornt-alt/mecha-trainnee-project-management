// frontend/tests/boards-project-journey.spec.js — The complete Boards × Projects user journey (Phase 2 Step 5).
//
// One linear walk through every workflow the phase promised, in the order a user would perform it:
// workspace → linked boards → create from project → verify link → edit → change link → unlink →
// re-link an unavailable board → back to the workspace → overview filtering. Then standalone creation
// and canvas tools, to prove nothing else regressed.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

const PROJECT_1_NAME = 'แดชบอร์ดสถานะสายการผลิต';
const PROJECT_3_NAME = 'รายงานผลการฝึกงาน Mecha';

function makeBoard({ id, title, projectId = '', updatedAt = '2026-01-01T00:00:00.000Z' }) {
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

const storedBoards = (page) => page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) || '[]'), STORAGE_KEY);
const pill = (page) => page.getByTestId('board-project-pill');

test('the full Boards × Projects journey', async ({ page }) => {
  await loginAs(page, 'emp-001');
  await seedBoards(page, [
    makeBoard({ id: 'journey-board', title: 'Journey board', projectId: '1', updatedAt: '2026-01-02T00:00:00.000Z' }),
    makeBoard({ id: 'journey-orphan', title: 'Orphan board', projectId: '999', updatedAt: '2026-01-01T00:00:00.000Z' }),
  ]);

  // 1. Open a Project Workspace.
  await page.goto(`${BASE}/projects/1`);
  await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });

  // 2. View its linked Boards — only the linked one, not the orphan.
  await expect(page.getByTestId('project-boards-count')).toHaveText('1 บอร์ด');
  await expect(page.getByTestId('project-board-link-journey-board')).toBeVisible();
  await expect(page.getByTestId('project-board-link-journey-orphan')).toHaveCount(0);

  // 3. Create a Board from that Project.
  await page.getByTestId('project-boards-create').click();
  await expect(page.getByTestId('boards-create-modal')).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('boards-create-project-locked')).toContainText(PROJECT_1_NAME);
  await page.getByTestId('boards-create-title').fill('Created in journey');
  await page.getByTestId('boards-create-submit').click();

  // 4. Confirm the Board is linked to the correct Project.
  await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
  await expect(pill(page)).toHaveAttribute('data-project-state', 'linked');
  await expect(pill(page)).toHaveText(PROJECT_1_NAME);
  const created = (await storedBoards(page)).find((b) => b.title === 'Created in journey');
  expect(created.projectId).toBe('1');

  // 5. Open and edit the Board — real content, persisted.
  await page.getByTitle('โพสต์อิท (S)').first().click();
  await page.getByTitle('Yellow').first().click();
  await expect(page.locator('.board-sticky')).toHaveCount(1);
  const titleInput = page.getByTitle('คลิกเพื่อเปลี่ยนชื่อบอร์ด');
  await titleInput.click();
  await titleInput.fill('Created in journey — edited');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);

  // 6. Change its linked Project.
  await pill(page).click();
  await page.getByTestId('board-link-project').selectOption('3');
  await page.getByRole('button', { name: /บันทึกลิงก์/ }).click();
  await expect(pill(page)).toHaveText(PROJECT_3_NAME);
  let stored = (await storedBoards(page)).find((b) => b.id === created.id);
  expect(stored.projectId).toBe('3');
  expect(stored.items).toHaveLength(1);          // editing content survived the relink
  expect(stored.title).toBe('Created in journey — edited');

  // 7. Unlink it and verify standalone state.
  await pill(page).click();
  await page.getByTestId('board-link-project').selectOption('');
  await page.getByRole('button', { name: /บันทึกลิงก์/ }).click();
  await expect(pill(page)).toHaveAttribute('data-project-state', 'none');
  stored = (await storedBoards(page)).find((b) => b.id === created.id);
  expect(stored.projectId).toBe('');

  // 8. Re-link a Board whose previous Project is unavailable.
  await page.goto(`${BASE}/boards/journey-orphan`);
  await expect(pill(page)).toBeVisible({ timeout: 15000 });
  await expect(pill(page)).toHaveAttribute('data-project-state', 'unavailable');
  await pill(page).click();
  await expect(page.getByTestId('board-link-unavailable-note')).toBeVisible();
  await page.getByTestId('board-link-project').selectOption('1');
  await page.getByRole('button', { name: /บันทึกลิงก์/ }).click();
  await expect(pill(page)).toHaveAttribute('data-project-state', 'linked');
  await expect(pill(page)).toHaveText(PROJECT_1_NAME);

  // 9. Return to the Project Workspace and verify the list and count.
  await page.goto(`${BASE}/projects/1`);
  await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('project-boards-count')).toHaveText('2 บอร์ด');
  await expect(page.getByTestId('project-board-link-journey-board')).toBeVisible();
  await expect(page.getByTestId('project-board-link-journey-orphan')).toBeVisible();
  // The board that was unlinked is no longer listed.
  await expect(page.getByTestId(`project-board-link-${created.id}`)).toHaveCount(0);

  // 10. Open Boards Overview and verify Project filtering.
  await page.getByRole('link', { name: 'เปิด Boards' }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}/boards\\?project=1$`), { timeout: 10000 });
  await expect(page.getByTestId('boards-project-filter')).toHaveValue('1');
  await expect(page.getByTestId('board-card-journey-board')).toBeVisible();
  await expect(page.getByTestId('board-card-journey-orphan')).toBeVisible();
  await expect(page.getByTestId(`board-card-${created.id}`)).toHaveCount(0);

  // Project 3 owns nothing here: the created board was unlinked in step 7, so it is standalone.
  await page.getByTestId('boards-project-filter').selectOption('3');
  await expect(page.getByTestId(`board-card-${created.id}`)).toHaveCount(0);
  await expect(page.getByTestId('board-card-journey-board')).toHaveCount(0);

  // Clearing the filter shows all three, including the standalone board.
  await page.getByTestId('boards-project-filter').selectOption('all');
  await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('3');
  await expect(page.getByTestId(`board-card-${created.id}`)).toBeVisible();
});

test('standalone creation and canvas tools still work', async ({ page }) => {
  await loginAs(page, 'emp-001');
  await seedBoards(page, []);

  await page.goto(`${BASE}/boards`);
  await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
  await page.getByTestId('boards-create-open').click();
  await page.getByTestId('boards-create-title').fill('Standalone journey');
  await page.getByTestId('boards-create-submit').click();
  await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

  // Standalone by default, and the canvas tools are intact.
  await expect(pill(page)).toHaveAttribute('data-project-state', 'none');
  await page.getByTitle('โพสต์อิท (S)').first().click();
  await page.getByTitle('Yellow').first().click();
  const sticky = page.locator('.board-sticky').first();
  await expect(sticky).toBeVisible();
  await sticky.click();
  await expect(page.locator('.board-selection-colors')).toBeVisible();
  await page.locator('.board-selection-action-delete').click();
  await expect(page.locator('.board-sticky')).toHaveCount(0);

  const stored = await storedBoards(page);
  expect(stored).toHaveLength(1);
  expect(stored[0].projectId).toBe('');
});
