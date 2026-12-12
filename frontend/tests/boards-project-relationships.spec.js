// frontend/tests/boards-project-relationships.spec.js — Managing Board × Project relationships (Phase 2 Step 4).
//
// Covers the project selector that replaced free-text project ids in the canvas: link, change, unlink and
// re-link, the unavailable state for stored ids that no longer resolve, the guarantee that an out-of-scope
// project name is never rendered, explicit-save semantics, and that unrelated board content survives a
// relationship update. Ends with regressions for overview filtering, the workspace panel and canvas tools.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

// From src/data/mockData.js: 1 and 3 are public; 6 is a private Section project emp-001 cannot see.
const PROJECT_1_NAME = 'แดชบอร์ดสถานะสายการผลิต';
const PROJECT_3_NAME = 'รายงานผลการฝึกงาน Mecha';
const OUT_OF_SCOPE_PROJECT_NAME = 'ปรับปรุงตู้ควบคุมสายพาน'; // project 6

function makeBoard({ id, title = 'Relation board', projectId = '', visibility = 'private', ownerId = 'emp-001' }) {
  const stamp = '2026-01-01T00:00:00.000Z';
  return {
    id,
    title,
    visibility,
    projectId,
    ownerId,
    createdAt: stamp,
    updatedAt: stamp,
    collaborators: [{ user: 'emp-002', role: 'edit' }],
    comments: [{ author: 'emp-002', text: 'ความเห็นเดิม', time: '09:30' }],
    groups: [],
    items: [],
    connectors: [],
    viewport: { panX: 0, panY: 0, scale: 1 },
  };
}

async function seedBoards(page, boards) {
  // addInitScript runs on *every* navigation, so guard with a marker: without it, each later page.goto
  // would silently rewrite the stored boards and undo the relationship change the test just made.
  await page.addInitScript(([key, payload]) => {
    if (window.localStorage.getItem('__mecha_test_seeded__')) return;
    window.localStorage.setItem(key, JSON.stringify(payload));
    window.localStorage.setItem('__mecha_test_seeded__', '1');
  }, [STORAGE_KEY, boards]);
}

const readBoards = (page) => page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) || '[]'), STORAGE_KEY);

async function openCanvas(page, boardId) {
  await page.goto(`${BASE}/boards/${boardId}`);
  await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('board-project-pill')).toBeVisible({ timeout: 10000 });
  // The toolbar is only interactive once the board header has hydrated.
  await expect(page.getByTitle('คลิกเพื่อเปลี่ยนชื่อบอร์ด')).toBeVisible({ timeout: 10000 });
}

const pill = (page) => page.getByTestId('board-project-pill');

async function openLinkModal(page) {
  await pill(page).click();
  await expect(page.getByTestId('board-link-project')).toBeVisible({ timeout: 10000 });
}

async function saveLink(page, value) {
  await page.getByTestId('board-link-project').selectOption(value);
  await page.getByRole('button', { name: /บันทึกลิงก์/ }).click();
  await expect(page.getByTestId('board-link-project')).toHaveCount(0);
}

test.describe('Board × Project relationship management', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
  });

  test('a standalone board can be linked to a visible project', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'rel-standalone', projectId: '' })]);
    await openCanvas(page, 'rel-standalone');

    // Starts standalone — and "standalone" is not the same as "unavailable".
    await expect(pill(page)).toHaveAttribute('data-project-state', 'none');

    await openLinkModal(page);
    await expect(page.getByTestId('board-link-project')).toHaveValue('');
    await saveLink(page, '1');

    await expect(pill(page)).toHaveAttribute('data-project-state', 'linked');
    await expect(pill(page)).toHaveText(PROJECT_1_NAME);

    const board = (await readBoards(page))[0];
    expect(board.projectId).toBe('1');

    await page.reload();
    await expect(pill(page)).toHaveText(PROJECT_1_NAME);
    await openLinkModal(page);
    await expect(page.getByTestId('board-link-project')).toHaveValue('1');
  });

  test("an existing linkage can be changed to another project", async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'rel-change', projectId: '1' })]);
    await openCanvas(page, 'rel-change');

    await expect(pill(page)).toHaveAttribute('data-project-state', 'linked');
    await expect(pill(page)).toHaveText(PROJECT_1_NAME);

    await openLinkModal(page);
    // The modal opens on the current relationship rather than an empty state.
    await expect(page.getByTestId('board-link-project')).toHaveValue('1');
    await saveLink(page, '3');

    await expect(pill(page)).toHaveText(PROJECT_3_NAME);
    expect((await readBoards(page))[0].projectId).toBe('3');
  });

  test('a board can be unlinked and becomes standalone', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'rel-unlink', projectId: '1' })]);
    await openCanvas(page, 'rel-unlink');
    await expect(pill(page)).toHaveText(PROJECT_1_NAME);

    await openLinkModal(page);
    await saveLink(page, '');

    await expect(pill(page)).toHaveAttribute('data-project-state', 'none');
    expect((await readBoards(page))[0].projectId).toBe('');
  });

  test('an unavailable board shows the unavailable state and can be re-linked', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'rel-broken', projectId: '999' })]);
    await openCanvas(page, 'rel-broken');

    // A broken relationship must read as unavailable, never as standalone.
    await expect(pill(page)).toHaveAttribute('data-project-state', 'unavailable');
    await expect(pill(page)).toHaveText('โปรเจกต์ไม่พร้อมใช้งาน');

    await openLinkModal(page);
    // The stored id is kept visible in the selector so the current state stays understandable.
    await expect(page.getByTestId('board-link-project')).toHaveValue('999');
    await expect(page.getByTestId('board-link-unavailable-note')).toBeVisible();
    await expect(page.locator('[data-testid="board-link-project"] option[value="999"]')).toHaveCount(1);

    await page.getByRole('button', { name: /บันทึกลิงก์/ }).click();
    await expect(pill(page)).toHaveAttribute('data-project-state', 'unavailable');
    expect((await readBoards(page))[0].projectId).toBe('999');
    await openLinkModal(page);
    await saveLink(page, '1');

    await expect(pill(page)).toHaveAttribute('data-project-state', 'linked');
    await expect(pill(page)).toHaveText(PROJECT_1_NAME);
    expect((await readBoards(page))[0].projectId).toBe('1');
  });

  test('an out-of-scope project name is never exposed', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'rel-scoped', projectId: '6' })]);
    await openCanvas(page, 'rel-scoped');

    await expect(pill(page)).toHaveAttribute('data-project-state', 'unavailable');
    await expect(pill(page)).not.toHaveText(OUT_OF_SCOPE_PROJECT_NAME);
    await expect(page.getByText(OUT_OF_SCOPE_PROJECT_NAME)).toHaveCount(0);

    await openLinkModal(page);
    await expect(page.getByTestId('board-link-unavailable-note')).toBeVisible();
    // Project 6 is not offered as a *choice* — the only entry carrying the stored id is the
    // "unavailable" placeholder that keeps the current state understandable.
    const optionTexts = await page.getByTestId('board-link-project').locator('option').allTextContents();
    expect(optionTexts.join(' ')).not.toContain(OUT_OF_SCOPE_PROJECT_NAME);
    const storedOption = page.locator('[data-testid="board-link-project"] option[value="6"]');
    await expect(storedOption).toHaveCount(1);
    await expect(storedOption).toHaveText(/โปรเจกต์ไม่พร้อมใช้งาน/);
    await expect(page.getByText(OUT_OF_SCOPE_PROJECT_NAME)).toHaveCount(0);
  });

  test('choosing standalone drops an inaccessible stored id', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'rel-drop', projectId: '6' })]);
    await openCanvas(page, 'rel-drop');

    await openLinkModal(page);
    await saveLink(page, '');

    await expect(pill(page)).toHaveAttribute('data-project-state', 'none');
    expect((await readBoards(page))[0].projectId).toBe('');
  });

  test('cancelling the modal leaves the relationship untouched', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'rel-cancel', projectId: '1' })]);
    await openCanvas(page, 'rel-cancel');

    await openLinkModal(page);
    await page.getByTestId('board-link-project').selectOption('3');
    await page.locator('.board-modal-cancel').click();
    await expect(page.getByTestId('board-link-project')).toHaveCount(0);

    // Nothing was saved: an explicit action is required to change a relationship.
    await expect(pill(page)).toHaveText(PROJECT_1_NAME);
    expect((await readBoards(page))[0].projectId).toBe('1');
  });

  test('linking preserves board content and metadata', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'rel-content', title: 'Keep my content', projectId: '' })]);
    await openCanvas(page, 'rel-content');

    // Add real content through the canvas, then change only the relationship.
    await page.getByTitle('โพสต์อิท (S)').first().click();
    await page.getByTitle('Yellow').first().click();
    await page.locator('.board-sticky').first().waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(300);
    expect(await page.locator('.board-sticky').count()).toBe(1);

    await openLinkModal(page);
    await saveLink(page, '1');
    await expect(pill(page)).toHaveText(PROJECT_1_NAME);

    const board = (await readBoards(page))[0];
    expect(board.projectId).toBe('1');           // the only intended change
    expect(board.id).toBe('rel-content');
    expect(board.title).toBe('Keep my content');
    expect(board.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(board.items).toHaveLength(1);
    expect(board.comments).toHaveLength(1);
    expect(board.comments[0].text).toBe('ความเห็นเดิม');
    expect(board.collaborators).toHaveLength(1);
    await expect(page.locator('.board-sticky')).toHaveCount(1);

    // And the content is still there after a reload.
    await page.reload();
    await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.board-sticky')).toHaveCount(1);
    await expect(pill(page)).toHaveText(PROJECT_1_NAME);
  });
});

test.describe('Relationship changes reach the rest of the module', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
  });

  test('the workspace Boards panel reflects the change after returning', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'rel-panel', title: 'Panel board', projectId: '' })]);

    // Not linked yet: the project 1 panel is empty.
    await page.goto(`${BASE}/projects/1`);
    await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('project-boards-empty')).toBeVisible();
    await expect(page.getByTestId('project-boards-count')).toHaveText('0 บอร์ด');

    // Link it from the canvas.
    await openCanvas(page, 'rel-panel');
    await openLinkModal(page);
    await saveLink(page, '1');

    // Back in the workspace the board is now listed.
    await page.goto(`${BASE}/projects/1`);
    await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('project-boards-count')).toHaveText('1 บอร์ด');
    await expect(page.getByTestId('project-board-link-rel-panel')).toBeVisible();
    await expect(page.getByTestId('project-boards-empty')).toHaveCount(0);
  });

  test('overview search and project filtering still work', async ({ page }) => {
    await seedBoards(page, [
      makeBoard({ id: 'rel-search-a', title: 'Alpha board', projectId: '1' }),
      makeBoard({ id: 'rel-search-b', title: 'Beta board', projectId: '3' }),
      makeBoard({ id: 'rel-search-c', title: 'Alpha standalone', projectId: '' }),
    ]);

    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('3');

    // Project filter
    await page.getByTestId('boards-project-filter').selectOption('1');
    await expect(page.getByTestId('board-card-rel-search-a')).toBeVisible();
    await expect(page.getByTestId('board-card-rel-search-b')).toHaveCount(0);
    await expect(page.getByTestId('board-card-rel-search-c')).toHaveCount(0);

    // Search on top of the filter
    await page.getByTestId('boards-search').fill('Alpha');
    await expect(page.getByTestId('board-card-rel-search-a')).toBeVisible();
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('1');

    // Clearing both restores everything
    await page.getByTestId('boards-search').fill('');
    await page.getByTestId('boards-project-filter').selectOption('all');
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('3');
  });

  test('canvas editing tools keep working after a relationship change', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ERROR: ' + m.text()); });

    await seedBoards(page, [makeBoard({ id: 'rel-tools', projectId: '1' })]);
    await openCanvas(page, 'rel-tools');

    await openLinkModal(page);
    await saveLink(page, '3');

    // Sticky creation, colour change and delete still work on the same board.
    await page.getByTitle('โพสต์อิท (S)').first().click();
    await page.getByTitle('Yellow').first().click();
    const sticky = page.locator('.board-sticky').first();
    await expect(sticky).toBeVisible();
    await expect(sticky).toHaveClass(/note-yellow/);

    await sticky.click();
    await page.locator('.board-selection-action-delete').click();
    await expect(page.locator('.board-sticky')).toHaveCount(0);

    expect(errors).toEqual([]);
  });
});
