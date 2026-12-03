// frontend/tests/boards-data-integrity.spec.js — Storage robustness and Project-id consistency (Phase 2 Step 5).
//
// Proves the module survives hostile localStorage (bad JSON, wrong shape, garbage entries), stale board
// routes, and mixed numeric/string project ids — without crashing, inventing data, or overwriting what is
// stored. Also covers repeated create/save interaction and unlinking an unavailable relationship.
//
// All storage is seeded through addInitScript (the page has no origin before the first navigation), and is
// guarded by a marker so later navigations never clobber what a test has just written.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/session';

const BASE = '/PROJECT-MANAGEMENT';
const STORAGE_KEY = 'mecha.boards.v1';

function makeBoard({ id, title = 'Integrity board', projectId = '', updatedAt = '2026-01-01T00:00:00.000Z' }) {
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

// Writes a raw string so malformed payloads can be simulated exactly as they would appear in storage.
async function seedRaw(page, raw) {
  await page.addInitScript(([key, value]) => {
    if (window.localStorage.getItem('__mecha_test_seeded__')) return;
    window.localStorage.setItem(key, value);
    window.localStorage.setItem('__mecha_test_seeded__', '1');
  }, [STORAGE_KEY, raw]);
}

const seedBoards = (page, boards) => seedRaw(page, JSON.stringify(boards));

const rawStorage = (page) => page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
const storedBoards = async (page) => JSON.parse((await rawStorage(page)) || '[]');

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ERROR: ' + m.text()); });
  return errors;
}

test.describe('Hostile or missing stored data', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
  });

  test('malformed JSON degrades to an empty overview without crashing', async ({ page }) => {
    const errors = collectErrors(page);
    await seedRaw(page, '{not json');

    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('0');
    expect(errors).toEqual([]);
  });

  test('a non-array payload degrades to an empty overview', async ({ page }) => {
    const errors = collectErrors(page);
    await seedRaw(page, '{"boards":[]}');

    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('0');
    expect(errors).toEqual([]);
  });

  test('an array of garbage entries does not crash the overview', async ({ page }) => {
    const errors = collectErrors(page);
    await seedRaw(page, JSON.stringify([null, 42, 'text', [], true]));

    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('0');
    await expect(page.getByTestId('boards-empty-mine')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('an array mixing real boards with garbage keeps the real boards', async ({ page }) => {
    const errors = collectErrors(page);
    const good = makeBoard({ id: 'ok-board', title: 'Healthy board', projectId: '1' });
    await seedRaw(page, JSON.stringify([null, good, 7]));

    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('board-card-ok-board')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('boards-section-mine').locator('.boards-section-count')).toHaveText('1');
    expect(errors).toEqual([]);
  });

  test('the workspace panel survives malformed storage', async ({ page }) => {
    const errors = collectErrors(page);
    await seedRaw(page, '<<<broken>>>');

    await page.goto(`${BASE}/projects/1`);
    await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('project-boards-empty')).toBeVisible();
    await expect(page.getByTestId('project-boards-count')).toHaveText('0 บอร์ด');
    expect(errors).toEqual([]);
  });

  test('malformed storage is never overwritten just by viewing it', async ({ page }) => {
    const payload = '<<<broken>>>';
    await seedRaw(page, payload);

    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
    // Reading must not rewrite the stored value: user data is only replaced by an explicit action.
    expect(await rawStorage(page)).toBe(payload);
  });
});

test.describe('Stale board routes', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
  });

  // A route that names a board that is not stored must show "not found" — never a live canvas for a
  // board that does not exist, and never a fallback to some other board.
  test('a board id that does not exist shows Board Not Found and changes nothing', async ({ page }) => {
    const errors = collectErrors(page);
    await seedBoards(page, [makeBoard({ id: 'real-board', title: 'Real board' })]);

    await page.goto(`${BASE}/boards/ghost-board`);
    await expect(page.getByTestId('board-not-found')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('board-canvas')).toHaveCount(0);
    await page.waitForTimeout(500);

    const stored = await storedBoards(page);
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe('real-board');
    expect(errors).toEqual([]);

    // The not-found state still offers a way back into the app.
    await page.getByTestId('board-not-found-back').click();
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
  });

  test('a board id that does not exist while storage is empty does not create a board', async ({ page }) => {
    const errors = collectErrors(page);
    await seedBoards(page, []);

    await page.goto(`${BASE}/boards/ghost-board`);
    await expect(page.getByTestId('board-not-found')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(500);

    expect(await rawStorage(page)).toBe('[]');
    expect(errors).toEqual([]);
  });
});

test.describe('Numeric vs string project ids', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
  });

  test('a numeric projectId behaves exactly like the stored string form', async ({ page }) => {
    await seedBoards(page, [
      makeBoard({ id: 'num-board', title: 'Numeric link', projectId: 1 }),
      makeBoard({ id: 'str-board', title: 'String link', projectId: '1' }),
    ]);

    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
    await page.getByTestId('boards-project-filter').selectOption('1');
    await expect(page.getByTestId('board-card-num-board')).toBeVisible();
    await expect(page.getByTestId('board-card-str-board')).toBeVisible();

    // Both resolve to the same linked state, never "unavailable".
    await expect(page.getByTestId('board-card-project-num-board')).toHaveText('แดชบอร์ดสถานะสายการผลิต');
    await expect(page.getByTestId('board-card-project-str-board')).toHaveText('แดชบอร์ดสถานะสายการผลิต');
  });

  test('the workspace panel lists numeric-id boards for the same project', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'num-board', title: 'Numeric link', projectId: 1 })]);
    await page.goto(`${BASE}/projects/1`);
    await expect(page.getByTestId('project-boards-panel')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('project-board-link-num-board')).toBeVisible();
    await expect(page.getByTestId('project-boards-count')).toHaveText('1 บอร์ด');
  });

  test('a projectId of "0" is a real id, not a blank one', async ({ page }) => {
    // 0 is not a real project here, so it must read as unavailable — never as standalone.
    await seedBoards(page, [makeBoard({ id: 'zero-board', title: 'Zero link', projectId: 0 })]);
    await page.goto(`${BASE}/boards`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('board-card-project-zero-board')).toHaveAttribute('data-project-state', 'unavailable');
  });
});

test.describe('Relationship edge cases', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'emp-001');
  });

  test('unlinking an unavailable relationship makes the board standalone', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'edge-unavailable', projectId: '999' })]);
    await page.goto(`${BASE}/boards/edge-unavailable`);
    await expect(page.getByTestId('board-project-pill')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('board-project-pill')).toHaveAttribute('data-project-state', 'unavailable');

    await page.getByTestId('board-project-pill').click();
    await page.getByTestId('board-link-project').selectOption('');
    await page.getByRole('button', { name: /บันทึกลิงก์/ }).click();

    await expect(page.getByTestId('board-project-pill')).toHaveAttribute('data-project-state', 'none');
    expect((await storedBoards(page))[0].projectId).toBe('');

    // The standalone board no longer appears under the stale project filter.
    await page.goto(`${BASE}/boards?project=999`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('board-card-edge-unavailable')).toHaveCount(0);
  });

  test('repeated create and save interactions never duplicate a board', async ({ page }) => {
    await seedBoards(page, []);
    await page.goto(`${BASE}/boards?project=1`);
    await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });

    for (const name of ['Repeat one', 'Repeat two', 'Repeat three']) {
      // Re-enter the project-filtered overview each round so every board is created with the project.
      await page.goto(`${BASE}/boards?project=1`);
      await expect(page.getByTestId('boards-page')).toBeVisible({ timeout: 10000 });
      await page.getByTestId('boards-create-open').click();
      await page.getByTestId('boards-create-title').fill(name);
      await page.getByTestId('boards-create-submit').click();
      await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 15000 });

      // Rename on the canvas then leave — exercises a save on top of the freshly created board.
      const titleInput = page.getByTitle('คลิกเพื่อเปลี่ยนชื่อบอร์ด');
      await titleInput.click();
      await titleInput.fill(`${name} saved`);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);
    }

    const stored = await storedBoards(page);
    expect(stored).toHaveLength(3);
    expect(new Set(stored.map((b) => b.id)).size).toBe(3);
    expect(stored.map((b) => b.title).sort()).toEqual(['Repeat one saved', 'Repeat three saved', 'Repeat two saved']);
    expect(stored.every((b) => b.projectId === '1')).toBe(true);
  });

  test('repeated "save link" clicks with the same project are idempotent', async ({ page }) => {
    await seedBoards(page, [makeBoard({ id: 'edge-idem', projectId: '' })]);
    await page.goto(`${BASE}/boards/edge-idem`);
    await expect(page.getByTestId('board-project-pill')).toBeVisible({ timeout: 15000 });

    for (let i = 0; i < 3; i += 1) {
      await page.getByTestId('board-project-pill').click();
      await page.getByTestId('board-link-project').selectOption('1');
      await page.getByRole('button', { name: /บันทึกลิงก์/ }).click();
      await expect(page.getByTestId('board-link-project')).toHaveCount(0);
    }

    const stored = await storedBoards(page);
    expect(stored).toHaveLength(1);
    expect(stored[0].projectId).toBe('1');
  });
});
