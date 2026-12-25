// frontend/tests/boards-project-states.spec.js — Boards Overview × Project association states (Phase 2 Step 2).
//
// Covers the three card states derived from resolveBoardProject() (linked / none / unavailable),
// the rule that an out-of-scope Project name is never exposed, the labelled synthetic filter
// option for a stale `?project=` deep link, and that search / section counts / project filtering
// still behave as before.
//
// Seeding note: boards are written straight to the same localStorage key the module owns
// (mecha.boards.v1). This is test setup, not mock data — src/data is untouched.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

// Names come from the real fixture (src/data/mockData.js). Project 1 is public, project 6 is a
// private Section project that emp-001 is not a member of.
const VISIBLE_PROJECT_NAME = 'แดชบอร์ดสถานะสายการผลิต'; // project id 1
const OUT_OF_SCOPE_PROJECT_NAME = 'ปรับปรุงตู้ควบคุมสายพาน'; // project id 6 (private, not emp-001's)

function makeBoard({ id, title, projectId = '', visibility = 'private', ownerId = 'emp-001', updatedAt }) {
  const stamp = updatedAt || '2026-01-01T00:00:00.000Z';
  return {
    id,
    title,
    visibility,
    projectId,
    ownerId,
    createdAt: stamp,
    updatedAt: stamp,
    collaborators: [],
    comments: [],
    groups: [],
    items: [],
    connectors: [],
    viewport: { panX: 0, panY: 0, scale: 1 },
  };
}

const BOARDS = [
  makeBoard({ id: 'board-linked', title: 'Linked board', projectId: '1', updatedAt: '2026-01-04T00:00:00.000Z' }),
  makeBoard({ id: 'board-standalone', title: 'Standalone board', projectId: '', updatedAt: '2026-01-03T00:00:00.000Z' }),
  makeBoard({ id: 'board-unavailable', title: 'Unavailable board', projectId: '999', updatedAt: '2026-01-02T00:00:00.000Z' }),
  makeBoard({ id: 'board-inaccessible', title: 'Inaccessible board', projectId: '6', updatedAt: '2026-01-01T00:00:00.000Z' }),
];

// Seed before any page script runs so loadBoards() sees the data on first render.
async function seedBoards(page, boards = BOARDS) {
  await page.addInitScript(([key, payload]) => {
    window.localStorage.setItem(key, JSON.stringify(payload));
  }, [STORAGE_KEY, boards]);
}

async function openOverview(page, url = `${BASE}/boards`) {
  await page.goto(url);
  await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
}

const cardProject = (page, boardId) => page.getByTestId(`board-card-project-${boardId}`);

test.describe('Boards overview — project association states', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
    await seedBoards(page);
  });

  test('linked board shows the actual project name', async ({ page }) => {
    await openOverview(page);

    const meta = cardProject(page, 'board-linked');
    await expect(meta).toHaveAttribute('data-project-state', 'linked');
    await expect(meta).toHaveText(VISIBLE_PROJECT_NAME);
    await expect(page.getByTestId('board-card-board-linked')).toContainText(VISIBLE_PROJECT_NAME);
  });

  test('standalone board shows "ไม่เชื่อมโปรเจกต์"', async ({ page }) => {
    await openOverview(page);

    const meta = cardProject(page, 'board-standalone');
    await expect(meta).toHaveAttribute('data-project-state', 'none');
    await expect(meta).toHaveText('ไม่เชื่อมโปรเจกต์');
  });

  test('board linked to an unknown project id shows "โปรเจกต์ไม่พร้อมใช้งาน"', async ({ page }) => {
    await openOverview(page);

    const meta = cardProject(page, 'board-unavailable');
    await expect(meta).toHaveAttribute('data-project-state', 'unavailable');
    await expect(meta).toHaveText('โปรเจกต์ไม่พร้อมใช้งาน');
    // An unresolvable link must never be downgraded to "standalone".
    await expect(meta).not.toHaveText('ไม่เชื่อมโปรเจกต์');
  });

  test('project name is never exposed when the project is outside the viewer scope', async ({ page }) => {
    await openOverview(page);

    // Project 6 exists but is private to another section, so emp-001 must not see it at all.
    const meta = cardProject(page, 'board-inaccessible');
    await expect(meta).toHaveAttribute('data-project-state', 'unavailable');
    await expect(meta).toHaveText('โปรเจกต์ไม่พร้อมใช้งาน');

    await expect(page.getByText(OUT_OF_SCOPE_PROJECT_NAME)).toHaveCount(0);
    // The raw id may still be shown for diagnostics, but never the name.
    await expect(page.locator('.boards-project-filter')).not.toContainText(OUT_OF_SCOPE_PROJECT_NAME);
  });

  test('stale ?project=999 deep link shows a valid labelled filter state', async ({ page }) => {
    await openOverview(page, `${BASE}/boards?project=999`);

    const select = page.getByTestId('boards-project-filter');
    await expect(select).toHaveValue('999');

    const selectedLabel = await select.evaluate((el) => (el.options[el.selectedIndex]?.textContent || '').trim());
    expect(selectedLabel).not.toBe('');
    expect(selectedLabel).toContain('โปรเจกต์ไม่พร้อมใช้งาน');
    expect(selectedLabel).toContain('999');

    // Filtering still works against the raw id, and the board keeps its unavailable state.
    await expect(page.getByTestId('board-card-board-unavailable')).toBeVisible();
    await expect(page.getByTestId('board-card-board-linked')).toHaveCount(0);
    await expect(cardProject(page, 'board-unavailable')).toHaveText('โปรเจกต์ไม่พร้อมใช้งาน');
  });

  test('a resolvable ?project=1 deep link adds no synthetic option', async ({ page }) => {
    await openOverview(page, `${BASE}/boards?project=1`);

    const select = page.getByTestId('boards-project-filter');
    await expect(select).toHaveValue('1');
    await expect(select.locator('option', { hasText: 'โปรเจกต์ไม่พร้อมใช้งาน' })).toHaveCount(0);
    await expect(page.getByTestId('board-card-board-linked')).toBeVisible();
    await expect(page.getByTestId('board-card-board-standalone')).toHaveCount(0);
  });
});

test.describe('Boards overview — existing search, counts and filtering unchanged', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
    await seedBoards(page);
    await openOverview(page);
  });

  test('section counts are unchanged', async ({ page }) => {
    // All four seeded boards are private and owned by emp-001, so exactly one section is filled.
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('4');
    await expect(page.getByTestId('boards-section-shared').locator('.boards-section-count')).toHaveText('0');
    await expect(page.getByTestId('boards-section-public').locator('.boards-section-count')).toHaveText('0');
    await expect(page.getByTestId('boards-empty-shared')).toBeVisible();
  });

  test('search still filters by title', async ({ page }) => {
    await page.getByTestId('boards-search').fill('Unavailable');
    await expect(page.getByTestId('board-card-board-unavailable')).toBeVisible();
    await expect(page.getByTestId('board-card-board-linked')).toHaveCount(0);
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('1');

    await page.getByTestId('boards-search').fill('');
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('4');
  });

  test('project filter still narrows by project id', async ({ page }) => {
    await page.getByTestId('boards-project-filter').selectOption('1');
    await expect(page.getByTestId('board-card-board-linked')).toBeVisible();
    await expect(page.getByTestId('board-card-board-standalone')).toHaveCount(0);
    await expect(page.getByTestId('board-card-board-inaccessible')).toHaveCount(0);

    await page.getByTestId('boards-project-filter').selectOption('all');
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('4');
  });
});
