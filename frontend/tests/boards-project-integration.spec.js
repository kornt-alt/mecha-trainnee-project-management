// frontend/tests/boards-project-integration.spec.js — Project Workspace × Boards (Phase 2 Step 3).
//
// Covers ProjectBoardsPanel inside the Project Overview sidebar: project-scoped listing,
// updatedAt ordering, count, empty state, board navigation, the filtered Boards Overview link,
// refresh on window focus, and that the workspace tabs + existing overview content are intact.
//
// Seeding note: boards are written to the same localStorage key the module owns (mecha.boards.v1).
// That is test setup, not mock data — src/data is untouched.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';
const WORKSPACE = `${BASE}/projects/1`;

function makeBoard({ id, title, projectId = '1', visibility = 'private', ownerId = 'emp-001', updatedAt }) {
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

// Three boards on project 1 (out of order on purpose), plus noise that must never leak in.
const PROJECT_ONE_BOARDS = [
  makeBoard({ id: 'board-a', title: 'Board A', projectId: '1', updatedAt: '2026-01-01T00:00:00.000Z' }),
  makeBoard({ id: 'board-b', title: 'Board B', projectId: '1', updatedAt: '2026-01-03T00:00:00.000Z' }),
  makeBoard({ id: 'board-c', title: 'Board C', projectId: '1', updatedAt: '2026-01-02T00:00:00.000Z' }),
];
const OTHER_PROJECT_BOARD = makeBoard({ id: 'board-other', title: 'Other project board', projectId: '5', updatedAt: '2026-02-01T00:00:00.000Z' });
const STANDALONE_BOARD = makeBoard({ id: 'board-standalone', title: 'Standalone board', projectId: '', updatedAt: '2026-02-02T00:00:00.000Z' });

async function seedBoards(page, boards) {
  await page.addInitScript(([key, payload]) => {
    window.localStorage.setItem(key, JSON.stringify(payload));
  }, [STORAGE_KEY, boards]);
}

async function openWorkspace(page) {
  await page.goto(WORKSPACE);
  await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });
}

const boardTitles = (page) => page.locator('[data-testid^="project-board-link-"] strong').allTextContents();

test.describe('Project Workspace — Boards panel', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
  });

  test('lists the boards linked to the current project only', async ({ page }) => {
    await seedBoards(page, [...PROJECT_ONE_BOARDS, OTHER_PROJECT_BOARD, STANDALONE_BOARD]);
    await openWorkspace(page);

    await expect(page.getByTestId('project-board-link-board-a')).toBeVisible();
    await expect(page.getByTestId('project-board-link-board-b')).toBeVisible();
    await expect(page.getByTestId('project-board-link-board-c')).toBeVisible();

    // Boards of another project, and unlinked boards, must not appear here.
    await expect(page.getByTestId('project-board-link-board-other')).toHaveCount(0);
    await expect(page.getByTestId('project-board-link-board-standalone')).toHaveCount(0);
    await expect(page.getByText('Other project board')).toHaveCount(0);
    await expect(page.getByText('Standalone board')).toHaveCount(0);
  });

  test('lists and counts only boards visible to the current actor', async ({ page }) => {
    const privateBoard = makeBoard({ id: 'hidden-private', title: 'Hidden private', ownerId: 'other' });
    await seedBoards(page, [
      PROJECT_ONE_BOARDS[0],
      { ...privateBoard, id: 'shared', collaborators: [{ userId: 'emp-001' }] },
      { ...privateBoard, id: 'public', visibility: 'public' },
      privateBoard,
    ]);
    await openWorkspace(page);
    for (const id of ['board-a', 'shared', 'public']) {
      await expect(page.getByTestId(`project-board-link-${id}`)).toBeVisible();
    }
    await expect(page.getByTestId('project-board-link-hidden-private')).toHaveCount(0);
    await expect(page.getByTestId('project-boards-count')).toHaveText('3 บอร์ด');
  });

  test('orders boards by updatedAt descending', async ({ page }) => {
    await seedBoards(page, [...PROJECT_ONE_BOARDS, OTHER_PROJECT_BOARD]);
    await openWorkspace(page);

    expect(await boardTitles(page)).toEqual(['Board B', 'Board C', 'Board A']);
  });

  test('shows the total number of linked boards', async ({ page }) => {
    await seedBoards(page, [...PROJECT_ONE_BOARDS, OTHER_PROJECT_BOARD, STANDALONE_BOARD]);
    await openWorkspace(page);

    await expect(page.getByTestId('project-boards-count')).toHaveText('3 บอร์ด');
  });

  test('shows an empty state when the project has no boards', async ({ page }) => {
    await seedBoards(page, [OTHER_PROJECT_BOARD, STANDALONE_BOARD,
      makeBoard({ id: 'hidden-private', title: 'Hidden private', ownerId: 'other' }),
    ]);
    await openWorkspace(page);

    await expect(page.getByTestId('project-boards-empty')).toBeVisible();
    await expect(page.getByTestId('project-boards-list')).toHaveCount(0);
    await expect(page.getByTestId('project-boards-count')).toHaveText('0 บอร์ด');
  });

  test('opens the board route when a board is clicked', async ({ page }) => {
    await seedBoards(page, PROJECT_ONE_BOARDS);
    await openWorkspace(page);

    await page.getByTestId('project-board-link-board-b').click();
    await expect(page).toHaveURL(new RegExp(`${BASE}/boards/board-b$`));
  });

  test('the Boards Overview link keeps the current project filter', async ({ page }) => {
    await seedBoards(page, [...PROJECT_ONE_BOARDS, OTHER_PROJECT_BOARD]);
    await openWorkspace(page);

    await page.getByRole('link', { name: 'เปิด Boards' }).click();
    await expect(page).toHaveURL(new RegExp(`${BASE}/boards\\?project=1$`));
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });

    // The filter must arrive applied, narrowing the overview to this project's boards.
    await expect(page.getByTestId('boards-project-filter')).toHaveValue('1');
    await expect(page.getByTestId('board-card-board-a')).toBeVisible();
    await expect(page.getByTestId('board-card-board-other')).toHaveCount(0);
  });

  test('refreshes the board list when the window regains focus', async ({ page }) => {
    await seedBoards(page, PROJECT_ONE_BOARDS);
    await openWorkspace(page);
    await expect(page.getByTestId('project-boards-count')).toHaveText('3 บอร์ด');

    // Simulate another surface (canvas / another tab) adding a board while we were away.
    await page.evaluate(([key, board]) => {
      const boards = JSON.parse(window.localStorage.getItem(key) || '[]');
      window.localStorage.setItem(key, JSON.stringify([...boards, board]));
    }, [STORAGE_KEY, makeBoard({ id: 'board-d', title: 'Board D', projectId: '1', updatedAt: '2026-01-09T00:00:00.000Z' })]);

    await page.evaluate(() => window.dispatchEvent(new Event('focus')));

    await expect(page.getByTestId('project-boards-count')).toHaveText('4 บอร์ด');
    await expect(page.getByTestId('project-board-link-board-d')).toBeVisible();
  });

  test('existing workspace tabs and overview content remain intact', async ({ page }) => {
    await seedBoards(page, PROJECT_ONE_BOARDS);
    await openWorkspace(page);

    for (const name of [/^ภาพรวม/, /^งาน/, /^บอร์ด/, /^ทีม/, /^สิ่งที่ส่งมอบ/, /^ไทม์ไลน์/, /^ประวัติ/]) {
      await expect(page.getByRole('tab', { name })).toBeVisible();
    }
    // The task Kanban tab is untouched by this change.
    await page.getByRole('tab', { name: /^บอร์ด/ }).click();
    await expect(page.getByRole('tab', { name: /^บอร์ด/ })).toHaveAttribute('aria-selected', 'true');

    // Back on overview, the new panel coexists with the other sidebar panels.
    await page.getByRole('tab', { name: /^ภาพรวม/ }).click();
    await expect(page.getByRole('heading', { name: 'บอร์ดโปรเจกต์' })).toBeVisible();
    await expect(page.getByTestId('project-boards-panel')).toBeVisible();
  });
});
