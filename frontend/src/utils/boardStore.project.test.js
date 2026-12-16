// frontend/src/utils/boardStore.project.test.js — project resolution layer for Boards (Phase 2 Step 1).
//
// Covers only the pure helpers: normalizeProjectId / resolveBoardProject / boardsOfProject,
// plus a compatibility guard proving board storage shape and the localStorage key are
// unchanged. No UI behaviour is asserted here.
import {
  boardMatchesProject,
  boardsOfProject,
  canViewBoard,
  createBlankBoard,
  loadBoards,
  normalizeProjectId,
  resolveBoardProject,
  saveBoards,
} from './boardStore';

// Same key the module has always used — asserted literally because it is a storage contract.
const STORAGE_KEY = 'mecha.boards.v1';

// Mirrors the real fixture: Project ids are numbers, board projectIds are strings.
const PROJECTS = [
  { id: 1, name: 'แดชบอร์ดสถานะสายการผลิต' },
  { id: 5, name: 'เว็บไซต์องค์กร Mecha 2026' },
  { id: 6, name: 'ปรับปรุงตู้ควบคุมสายพาน' },
];

const board = (overrides = {}) => ({
  id: 'board-x',
  title: 'Board',
  projectId: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

beforeEach(() => window.localStorage.removeItem(STORAGE_KEY));
afterEach(() => window.localStorage.removeItem(STORAGE_KEY));

describe('normalizeProjectId', () => {
  it('collapses empty-ish values to an empty string', () => {
    expect(normalizeProjectId('')).toBe('');
    expect(normalizeProjectId(null)).toBe('');
    expect(normalizeProjectId(undefined)).toBe('');
    expect(normalizeProjectId('   ')).toBe('');
  });

  it('keeps 0 as a real id instead of treating it as empty', () => {
    expect(normalizeProjectId(0)).toBe('0');
    expect(normalizeProjectId('0')).toBe('0');
  });

  it('converts numbers and trims surrounding whitespace', () => {
    expect(normalizeProjectId(1)).toBe('1');
    expect(normalizeProjectId(' 7 ')).toBe('7');
  });
});

describe('resolveBoardProject', () => {
  it('returns none for a standalone board', () => {
    expect(resolveBoardProject('', PROJECTS)).toEqual({ state: 'none', project: null });
    expect(resolveBoardProject(null, PROJECTS)).toEqual({ state: 'none', project: null });
    expect(resolveBoardProject(undefined, PROJECTS)).toEqual({ state: 'none', project: null });
    expect(resolveBoardProject('  ', PROJECTS)).toEqual({ state: 'none', project: null });
  });

  it('returns linked and the actual project when the id matches', () => {
    const result = resolveBoardProject('1', PROJECTS);
    expect(result.state).toBe('linked');
    expect(result.project).toBe(PROJECTS[0]);
  });

  it('compares numeric Project ids against string board projectIds', () => {
    expect(resolveBoardProject('6', PROJECTS).state).toBe('linked');
    expect(resolveBoardProject(6, PROJECTS).state).toBe('linked');
    expect(resolveBoardProject(' 6 ', PROJECTS).state).toBe('linked');
  });

  it('returns unavailable for an id that is not in the supplied projects', () => {
    expect(resolveBoardProject('999', PROJECTS)).toEqual({ state: 'unavailable', project: null });
    // A private project filtered out of the viewer's list is indistinguishable from a deleted
    // one — both must read as unavailable rather than pretending the board is standalone.
    const visibleOnly = PROJECTS.filter((project) => project.id !== 6);
    expect(resolveBoardProject('6', visibleOnly)).toEqual({ state: 'unavailable', project: null });
  });

  it('handles empty or missing project lists without throwing', () => {
    expect(resolveBoardProject('1', [])).toEqual({ state: 'unavailable', project: null });
    expect(resolveBoardProject('1', undefined)).toEqual({ state: 'unavailable', project: null });
    expect(resolveBoardProject('1', null)).toEqual({ state: 'unavailable', project: null });
  });

  it('only ever yields one of the three documented states', () => {
    const inputs = ['', '1', '6', '999', null, undefined, 0];
    inputs.forEach((input) => {
      expect(['none', 'linked', 'unavailable']).toContain(resolveBoardProject(input, PROJECTS).state);
    });
  });

  it('does not mutate the supplied project list', () => {
    const snapshot = JSON.stringify(PROJECTS);
    resolveBoardProject('1', PROJECTS);
    resolveBoardProject('999', PROJECTS);
    expect(JSON.stringify(PROJECTS)).toBe(snapshot);
  });
});

describe('boardsOfProject', () => {
  it('returns only boards belonging to the project', () => {
    const boards = [
      board({ id: 'a', projectId: '1' }),
      board({ id: 'b', projectId: '6' }),
      board({ id: 'c', projectId: '' }),
      board({ id: 'd' }),
      board({ id: 'e', projectId: '1' }),
    ];
    expect(boardsOfProject(boards, '1').map((item) => item.id)).toEqual(['a', 'e']);
    expect(boardsOfProject(boards, 1).map((item) => item.id)).toEqual(['a', 'e']);
  });

  it('orders by updatedAt descending', () => {
    const boards = [
      board({ id: 'old', projectId: '1', updatedAt: '2026-01-01T00:00:00.000Z' }),
      board({ id: 'new', projectId: '1', updatedAt: '2026-03-01T00:00:00.000Z' }),
      board({ id: 'mid', projectId: '1', updatedAt: '2026-02-01T00:00:00.000Z' }),
    ];
    expect(boardsOfProject(boards, '1').map((item) => item.id)).toEqual(['new', 'mid', 'old']);
  });

  it('falls back to createdAt when updatedAt is missing or unparseable', () => {
    const boards = [
      board({ id: 'no-updated', projectId: '1', updatedAt: '', createdAt: '2026-05-01T00:00:00.000Z' }),
      board({ id: 'bad-updated', projectId: '1', updatedAt: 'not-a-date', createdAt: '2026-04-01T00:00:00.000Z' }),
      board({ id: 'dated', projectId: '1', updatedAt: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(boardsOfProject(boards, '1').map((item) => item.id)).toEqual(['no-updated', 'bad-updated', 'dated']);
  });

  it('sorts undated boards last without throwing', () => {
    const boards = [
      board({ id: 'undated', projectId: '1', updatedAt: undefined, createdAt: undefined }),
      board({ id: 'dated', projectId: '1', updatedAt: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(boardsOfProject(boards, '1').map((item) => item.id)).toEqual(['dated', 'undated']);
  });

  it('returns no boards for an empty project id or unusable input', () => {
    const boards = [board({ id: 'a', projectId: '1' })];
    expect(boardsOfProject(boards, '')).toEqual([]);
    expect(boardsOfProject(boards, null)).toEqual([]);
    expect(boardsOfProject([], '1')).toEqual([]);
    expect(boardsOfProject(undefined, '1')).toEqual([]);
    expect(boardsOfProject(null, '1')).toEqual([]);
  });

  it('does not reorder or mutate the caller’s array', () => {
    const boards = [
      board({ id: 'older', projectId: '1', updatedAt: '2026-01-01T00:00:00.000Z' }),
      board({ id: 'newer', projectId: '1', updatedAt: '2026-02-01T00:00:00.000Z' }),
    ];
    boardsOfProject(boards, '1');
    expect(boards.map((item) => item.id)).toEqual(['older', 'newer']);
  });
});

describe('board storage compatibility', () => {
  it('creates boards with a string projectId and the unchanged field set', () => {
    const created = createBlankBoard({ title: 'Sprint Planning', projectId: 5 });
    expect(created.projectId).toBe('5');
    expect(Object.keys(created).sort()).toEqual([
      'collaborators',
      'comments',
      'connectors',
      'createdAt',
      'groups',
      'id',
      'items',
      'ownerId',
      'projectId',
      'title',
      'updatedAt',
      'viewport',
      'visibility',
    ]);
  });

  it('defaults to a standalone board when no project is given', () => {
    const created = createBlankBoard({ title: 'Standalone' });
    expect(created.projectId).toBe('');
    expect(resolveBoardProject(created.projectId, PROJECTS)).toEqual({ state: 'none', project: null });
  });

  it('round-trips a project-linked board through the same localStorage key', () => {
    const created = createBlankBoard({ title: 'Linked', projectId: 1, ownerId: 'emp-001' });
    saveBoards([created]);

    const raw = window.localStorage.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw)[0].projectId).toBe('1');

    const loaded = loadBoards();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].projectId).toBe('1');
    expect(boardsOfProject(loaded, 1)).toHaveLength(1);
  });

  it('leaves boardMatchesProject comparing across number/string ids', () => {
    expect(boardMatchesProject({ projectId: '1' }, { id: 1 })).toBe(true);
    expect(boardMatchesProject({ projectId: 1 }, { id: '1' })).toBe(true);
    expect(boardMatchesProject({ projectId: '1' }, { id: 5 })).toBe(false);
    expect(boardMatchesProject({ projectId: '' }, { id: 1 })).toBe(false);
    expect(boardMatchesProject(null, { id: 1 })).toBe(false);
  });

  it('does not rewrite stored projectIds it cannot resolve', () => {
    // Legacy free-text links from the canvas must survive untouched, flagged unavailable later.
    const legacy = createBlankBoard({ title: 'Legacy', projectId: 'Rigid-FPCA-Layer1' });
    saveBoards([legacy]);
    const loaded = loadBoards();
    expect(loaded[0].projectId).toBe('Rigid-FPCA-Layer1');
    expect(resolveBoardProject(loaded[0].projectId, PROJECTS).state).toBe('unavailable');
    expect(loaded[0].projectId).toBe('Rigid-FPCA-Layer1');
  });

  // ── Storage sanitisation (Phase 2 Step 5) ─────────────────────────────────
  // A corrupted array used to throw during render at `null.projectId`, blanking the whole page.
  it('drops stored entries that cannot be a board', () => {
    const good = createBlankBoard({ title: 'Healthy' });
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([null, 42, 'text', [], true, good]));
    const loaded = loadBoards();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].title).toBe('Healthy');
  });

  it('keeps object entries untouched, even if incomplete', () => {
    // No inventing fields and no dropping: an object is left exactly as stored.
    const partial = { title: 'No id yet', projectId: '1' };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([partial]));
    expect(loadBoards()).toEqual([partial]);
  });

  it('does not rewrite a corrupted payload just by loading it', () => {
    const payload = '[null]';
    window.localStorage.setItem(STORAGE_KEY, payload);
    loadBoards();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(payload);
  });
});

test('board visibility includes public boards, owners, and listed collaborators only', () => {
  const actor = 'emp-001';
  expect(canViewBoard(board({ ownerId: actor }), actor)).toBe(true);
  expect(canViewBoard(board({ ownerId: 'other', collaborators: [{ userId: actor }] }), actor)).toBe(true);
  expect(canViewBoard(board({ ownerId: 'other', collaborators: [{ user: actor }] }), actor)).toBe(true);
  expect(canViewBoard(board({ ownerId: 'other', visibility: 'public' }), actor)).toBe(true);
  expect(canViewBoard(board({ ownerId: 'other', visibility: 'private' }), actor)).toBe(false);
  expect(canViewBoard(board({ collaborators: [{}] }), '')).toBe(false);
});

describe('permission and unavailable-storage safeguards', () => {
  it('allows board edits for owners and editors, but not Viewer collaborators', () => {
    const { canEditBoard } = require('./boardStore');
    const b = board({ ownerId: 'owner', collaborators: [
      { userId: 'editor', role: 'edit' },
      { userId: 'viewer', role: 'view' },
      { userId: 'legacy', role: undefined },
    ] });
    expect(canEditBoard(b, 'owner')).toBe(true);
    expect(canEditBoard(b, 'editor')).toBe(true);
    expect(canEditBoard(b, 'viewer')).toBe(false);
    expect(canEditBoard(b, 'legacy')).toBe(false);
  });

  it('reports failed writes and resumes saving after a successful read', () => {
    const setSpy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(saveBoards([])).toBe(false);
    setSpy.mockRestore();
    expect(saveBoards([])).toBe(true);
  });

  it('does not write an assumed-empty board list after localStorage read failure', () => {
    const { boardStorageReadFailed } = require('./boardStore');
    const existing = '[{"id":"preserve-me"}]';
    window.localStorage.setItem(STORAGE_KEY, existing);
    const getSpy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('storage blocked'); });
    expect(loadBoards()).toEqual([]);
    expect(boardStorageReadFailed()).toBe(true);
    expect(saveBoards([])).toBe(false);
    getSpy.mockRestore();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(existing);
    expect(loadBoards()).toEqual([{ id: 'preserve-me' }]);
    expect(saveBoards([{ id: 'updated' }])).toBe(true);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('[{"id":"updated"}]');
  });

  it('aborts targeted update if the latest storage read fails', () => {
    const { updateStoredBoard } = require('./boardStore');
    const getSpy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(updateStoredBoard({ id: 'target' })).toEqual({ ok: false, reason: 'read-failed' });
    getSpy.mockRestore();
  });

  it('updates a target against the latest stored boards and preserves unrelated updates', () => {
    const { updateStoredBoard } = require('./boardStore');
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([{ id: 'target', title: 'old' }, { id: 'other', title: 'newer' }]));
    expect(updateStoredBoard({ id: 'target', title: 'changed' }).ok).toBe(true);
    expect(loadBoards()).toEqual([{ id: 'target', title: 'changed' }, { id: 'other', title: 'newer' }]);
  });

  it('does not recreate a board deleted after the canvas loaded it', () => {
    const { updateStoredBoard } = require('./boardStore');
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([{ id: 'other' }]));
    expect(updateStoredBoard({ id: 'deleted', title: 'stale' })).toEqual({ ok: false, reason: 'not-found' });
    expect(loadBoards()).toEqual([{ id: 'other' }]);
  });

  it('continues to use the existing malformed JSON empty-list fallback', () => {
    window.localStorage.setItem(STORAGE_KEY, '{invalid');
    expect(loadBoards()).toEqual([]);
  });
});
