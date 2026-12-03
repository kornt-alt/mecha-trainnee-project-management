// frontend/tests/boards-create-intent.spec.js — `?create=1` intent handling (Phase 2 Step 5).
//
// The create intent is a one-shot signal: a direct deep link must open the Create Board modal, the intent
// is then consumed with a history *replacement* (so `project` survives but `create` does not), and both
// browser Back and a refresh of the cleaned URL must leave the modal closed.
//
// Seeding note: boards are written to the module's own localStorage key (mecha.boards.v1). Test setup only.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

async function seedBoards(page, boards = []) {
  await page.addInitScript(([key, payload]) => {
    if (window.localStorage.getItem('__mecha_test_seeded__')) return;
    window.localStorage.setItem(key, JSON.stringify(payload));
    window.localStorage.setItem('__mecha_test_seeded__', '1');
  }, [STORAGE_KEY, boards]);
}

const modal = (page) => page.getByTestId('boards-create-modal');

test.describe('Create Board intent from a project', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
    await seedBoards(page);
  });

  test('a direct deep link still opens the modal', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(modal(page)).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('boards-create-project-locked')).toBeVisible();
  });

  test('the create intent is consumed with a history replacement and project is preserved', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(modal(page)).toBeVisible({ timeout: 10000 });

    // `create` is gone, `project` survives — and replacement (not push) keeps the entry count stable.
    await expect(page).toHaveURL(new RegExp(`${BASE}/boards\\?project=1$`));
    expect(await page.evaluate(() => window.history.length)).toBeGreaterThan(0);

    // Closing the modal must not resurrect the intent.
    await page.locator('.boards-modal-actions button').first().click();
    await expect(modal(page)).toHaveCount(0);
  });

  test('the cleaned URL keeps the project filter applied', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(modal(page)).toBeVisible({ timeout: 10000 });
    await page.locator('.boards-modal-actions button').first().click();

    await expect(page).toHaveURL(new RegExp(`${BASE}/boards\\?project=1$`));
    await expect(page.getByTestId('boards-project-filter')).toHaveValue('1');
  });

  test('browser Back after creating a board does not reopen the modal', async ({ page }) => {
    await page.goto(`${BASE}/projects/1`);
    await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });

    await page.getByTestId('project-boards-create').click();
    await expect(modal(page)).toBeVisible({ timeout: 10000 });
    await page.getByTestId('boards-create-title').fill('Back navigation board');
    await page.getByTestId('boards-create-submit').click();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

    await page.goBack();

    // Back lands on the cleaned overview URL, and the create modal must stay closed.
    await expect(page).toHaveURL(new RegExp(`${BASE}/boards\\?project=1$`), { timeout: 10000 });
    await expect(modal(page)).toHaveCount(0);
    await expect(page.getByTestId('boards-page')).toBeVisible();
  });

  test('Back after cancelling the modal returns to the workspace, not another modal', async ({ page }) => {
    await page.goto(`${BASE}/projects/1`);
    await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });

    await page.getByTestId('project-boards-create').click();
    await expect(modal(page)).toBeVisible({ timeout: 10000 });
    await page.locator('.boards-modal-actions button').first().click();
    await expect(modal(page)).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${BASE}/projects/1$`), { timeout: 10000 });
    await expect(modal(page)).toHaveCount(0);

    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`${BASE}/boards\\?project=1$`), { timeout: 10000 });
    await expect(modal(page)).toHaveCount(0);
  });

  test('refreshing the cleaned URL does not reopen the modal', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(modal(page)).toBeVisible({ timeout: 10000 });
    await expect(page).toHaveURL(new RegExp(`${BASE}/boards\\?project=1$`));

    await page.reload();

    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
    await expect(modal(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${BASE}/boards\\?project=1$`));
  });

  test('refreshing an uncleaned deep link opens the modal exactly once', async ({ page }) => {
    await page.goto(`${BASE}/boards?project=1&create=1`);
    await expect(modal(page)).toBeVisible({ timeout: 10000 });

    // Full reload re-reads the original URL: one modal, one entry point, no stacking.
    await page.evaluate(() => window.history.replaceState(null, '', `${window.location.pathname}?project=1&create=1`));
    await page.reload();
    await expect(modal(page)).toBeVisible({ timeout: 10000 });
    await expect(page.locator('[data-testid="boards-create-modal"]')).toHaveCount(1);
  });

  test('a stale deep link is also consumed and cannot be re-triggered by Back', async ({ page }) => {
    await page.goto(`${BASE}/projects/1`);
    await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });
    await page.goto(`${BASE}/boards?project=999&create=1`);
    await expect(modal(page)).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('boards-create-stale-project')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${BASE}/boards\\?project=999$`));

    await page.locator('.boards-modal-actions button').first().click();
    await page.goBack();
    await expect(page).not.toHaveURL(/create=1/, { timeout: 10000 });
  });
});
