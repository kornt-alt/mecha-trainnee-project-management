// frontend/src/components/boards/BoardCanvas.access.test.js — Regression: opening a board by direct URL
// (/boards/:boardId) must apply the same visibility rule (canViewBoard) as the overview and the project
// panel. A private board owned by someone else resolves to the "not found" surface instead of opening,
// while the owner, a listed collaborator, and any visitor (public board) still load the canvas.
// Blocking is read-only: storage must be left exactly as it was.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import BoardCanvas from './BoardCanvas';
import { BOARD_STORAGE_KEY } from '../../utils/boardStore';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/boards/route-target', state: null }),
  useNavigate: () => mockNavigate,
}));

jest.mock('../../context/MockDataContext', () => ({
  useMockData: () => ({
    actorId: 'emp-001',
    projects: [{ id: 1, name: 'Project One' }],
  }),
}));

const board = (overrides = {}) => ({
  id: 'board-x',
  title: 'Board',
  visibility: 'private',
  projectId: '',
  ownerId: 'emp-008',
  collaborators: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  items: [],
  groups: [],
  connectors: [],
  comments: [],
  viewport: { panX: 0, panY: 0, scale: 1 },
  ...overrides,
});

const BOARDS = [
  board({ id: 'mine', title: 'Owner board', ownerId: 'emp-001' }),
  board({ id: 'editor', title: 'Editor board', collaborators: [{ userId: 'emp-001', role: 'edit' }] }),
  board({ id: 'shared', title: 'Shared board', collaborators: [{ userId: 'emp-001', role: 'view' }], items: [{ id: 'note1', type: 'sticky', x: 10, y: 10, width: 180, height: 140, text: 'original' }] }),
  board({ id: 'legacy', title: 'Legacy board', collaborators: [{ userId: 'emp-001' }] }),
  board({ id: 'open', title: 'Public board', visibility: 'public' }),
  board({ id: 'hidden', title: 'Hidden private board' }),
];

let container;
let root;
let previousActEnvironment;

const mountBoard = (boardId) => {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  act(() => root.render(<BoardCanvas boardId={boardId} />));
};

const canvas = () => container.querySelector('[data-testid="board-canvas"]');
const notFound = () => container.querySelector('[data-testid="board-not-found"]');

const setTextareaValue = (textarea, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
};

beforeEach(() => {
  mockNavigate.mockClear();
  previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify(BOARDS));
});

afterEach(() => {
  // Restore Storage spies even when an assertion fails, before setup/cleanup touches localStorage.
  jest.restoreAllMocks();
  jest.useRealTimers();
  if (root) act(() => root.unmount());
  if (container) container.remove();
  root = null;
  container = null;
  window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  window.localStorage.clear();
});

test.each([
  ['mine', 'Owner board'],
  ['shared', 'Shared board'],
  ['legacy', 'Legacy board'],
  ['open', 'Public board'],
])('direct URL still opens the board for the owner, a listed collaborator, and public visitors (%s)', (boardId, title) => {
  mountBoard(boardId);
  expect(notFound()).toBeNull();
  expect(canvas()).not.toBeNull();
  expect(container.querySelector('.board-title-input').value).toBe(title);
});

test('direct URL to another actor’s private board is blocked behind not-found', () => {
  mountBoard('hidden');
  expect(notFound()).not.toBeNull();
  expect(canvas()).toBeNull();
  // The blocked board must not leak its title through the not-found surface.
  expect(container.textContent).not.toContain('Hidden private board');
  // Blocking is read-only: storage still holds every board, byte-for-byte unchanged.
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(JSON.stringify(BOARDS));
});

test('a direct URL without a usable board id still resolves to not found', () => {
  mountBoard('ghost');
  expect(notFound()).not.toBeNull();
  expect(canvas()).toBeNull();
});


test('Viewer cannot submit comments or use image upload controls', () => {
  mountBoard('shared');
  act(() => container.querySelector('[aria-label="ความคิดเห็นบนบอร์ด"]').click());
  expect(container.querySelector('.board-comment-form')).toBeNull();
  expect(container.querySelector('#boardImageFileInput')).toBeNull();
});

test('Viewer can open and inspect a board but is rendered read-only', () => {
  mountBoard('shared');
  expect(canvas().getAttribute('data-readonly')).toBe('true');
  expect(canvas().classList.contains('board-canvas-readonly')).toBe(true);
  expect(container.querySelector('.board-readonly-notice')).not.toBeNull();
  expect(container.querySelector('[data-testid="board-undo"]')).not.toBeNull();
  const editor = container.querySelector('textarea[data-editor="note1"]');
  expect(editor).not.toBeNull();
  editor.value = 'attempted change';
  act(() => editor.dispatchEvent(new Event('change', { bubbles: true })));
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)).find((b) => b.id === 'shared').items[0].text).toBe('original');
});

test('Editor collaborator retains editing access', () => {
  mountBoard('editor');
  expect(canvas().getAttribute('data-readonly')).toBe('false');
  expect(container.querySelector('.board-left-dock')).not.toBeNull();
  expect(container.querySelector('.board-share-btn')).toBeNull();
  expect(container.querySelector('[data-testid="board-project-pill"]').disabled).toBe(true);
  expect(container.querySelector('[data-testid="board-delete-btn"]').disabled).toBe(true);
});


test('Owner retains sharing and deletion management controls', () => {
  mountBoard('mine');
  expect(container.querySelector('.board-share-btn')).not.toBeNull();
  expect(container.querySelector('[data-testid="board-delete-btn"]').disabled).toBe(false);
});

test('owner invitation persists the selected Viewer role', () => {
  mountBoard('mine');
  act(() => container.querySelector('.board-share-btn').click());
  const form = container.querySelector('.board-share-form');
  const user = form.querySelector('input[type="text"]');
  const role = form.querySelector('select');
  user.value = 'emp-002';
  role.value = 'view';
  act(() => {
    user.dispatchEvent(new Event('input', { bubbles: true }));
    role.dispatchEvent(new Event('change', { bubbles: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  const saved = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)).find((b) => b.id === 'mine');
  expect(saved.collaborators).toContainEqual({ user: 'emp-002', role: 'view' });
});


test('Viewer group-title handler rejects edits before persistence', () => {
  const group = { id: 'group1', title: 'Original group', x: 0, y: 0, width: 300, height: 200 };
  const viewerBoard = board({
    id: 'shared',
    collaborators: [{ userId: 'emp-001', role: 'view' }],
    groups: [group],
  });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([...BOARDS.filter((item) => item.id !== 'shared'), viewerBoard]));
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  const writes = jest.spyOn(Storage.prototype, 'setItem');
  mountBoard('shared');
  const title = container.querySelector('.board-group-title-input');
  expect(title).not.toBeNull();
  title.value = 'Changed by viewer';
  act(() => title.dispatchEvent(new Event('change', { bubbles: true })));
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)).find((item) => item.id === 'shared').groups).toEqual([group]);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(writes).not.toHaveBeenCalled();
  writes.mockRestore();
});


test('failed sticky creation restores board and does not add undo history', () => {
  const ownerBoard = board({ id: 'mine', title: 'Owner board', ownerId: 'emp-001' });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  const originalSetItem = Storage.prototype.setItem;
  const writeSpy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  act(() => container.querySelector('[aria-label="โพสต์อิท (S)"]').click());
  const addSticky = container.querySelector('.board-sticky-color-btn');
  expect(addSticky).not.toBeNull();
  act(() => addSticky.click());
  expect(container.querySelectorAll('.board-canvas-item')).toHaveLength(0);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  expect(container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]').disabled).toBe(true);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  writeSpy.mockRestore();
  Storage.prototype.setItem = originalSetItem;
});


test('failed pending-text flush keeps creation dialog and editing session without navigating or creating a board', () => {
  const ownerBoard = board({ id: 'mine', title: 'Owner board', ownerId: 'emp-001', items: [{ id: 'note1', type: 'sticky', x: 10, y: 10, width: 180, height: 140, text: 'before' }] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const editor = container.querySelector('textarea[data-editor="note1"]');
  act(() => setTextareaValue(editor, 'latest draft'));
  act(() => container.querySelector('.board-menu-btn').click());
  act(() => [...container.querySelectorAll('.board-dropdown-item')].find((button) => button.textContent.includes('สร้างบอร์ดใหม่')).click());
  const originalSetItem = Storage.prototype.setItem;
  const writeFailure = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  const form = container.querySelector('.board-modal-form');
  act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(container.querySelector('.board-modal-form')).not.toBeNull();
  expect(container.querySelector('textarea[data-editor="note1"]').value).toBe('latest draft');
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY)).map((saved) => saved.id)).toEqual(['mine']);
  writeFailure.mockRestore();
  Storage.prototype.setItem = originalSetItem;
});

const dispatchPointer = (target, type, x, y, options = {}) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, ...options }));

test('failed item drag restores previous selection and saved board content', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', items: [
    { id: 'first', type: 'sticky', x: 10, y: 10, width: 100, height: 80, text: 'first' },
    { id: 'second', type: 'sticky', x: 200, y: 10, width: 100, height: 80, text: 'second' },
  ] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const first = container.querySelector('[data-obj-id="first"]');
  const second = container.querySelector('[data-obj-id="second"]');
  act(() => { dispatchPointer(first, 'pointerdown', 10, 10); dispatchPointer(window, 'pointerup', 10, 10); });
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  const originalSetItem = Storage.prototype.setItem;
  const writeFailure = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  act(() => { dispatchPointer(second, 'pointerdown', 20, 20); dispatchPointer(window, 'pointermove', 50, 45); dispatchPointer(window, 'pointerup', 50, 45); });
  expect(container.querySelector('[data-obj-id="first"]').classList.contains('selected')).toBe(true);
  expect(container.querySelector('[data-obj-id="second"]').classList.contains('selected')).toBe(false);
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual(ownerBoard.items);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  writeFailure.mockRestore();
  Storage.prototype.setItem = originalSetItem;
});

test('failed group drag restores previous selection and saved board content', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', items: [{ id: 'first', type: 'sticky', x: 10, y: 10, width: 100, height: 80, text: 'first' }], groups: [{ id: 'group1', title: 'Group', x: 200, y: 10, width: 200, height: 150 }] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const first = container.querySelector('[data-obj-id="first"]');
  const group = container.querySelector('.board-group[data-obj-id="group1"]');
  act(() => { dispatchPointer(first, 'pointerdown', 10, 10); dispatchPointer(window, 'pointerup', 10, 10); });
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  const originalSetItem = Storage.prototype.setItem;
  const writeFailure = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  act(() => { dispatchPointer(group, 'pointerdown', 20, 20); dispatchPointer(window, 'pointermove', 60, 55); dispatchPointer(window, 'pointerup', 60, 55); });
  expect(container.querySelector('[data-obj-id="first"]').classList.contains('selected')).toBe(true);
  expect(container.querySelector('.board-group[data-obj-id="group1"]').classList.contains('selected')).toBe(false);
  const savedBoard = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0];
  expect(savedBoard.items).toEqual(ownerBoard.items);
  expect(savedBoard.groups).toEqual(ownerBoard.groups);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  writeFailure.mockRestore();
  Storage.prototype.setItem = originalSetItem;
});

test('failed text save remains visible and retry persists the latest draft', () => {
  jest.useFakeTimers();
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', items: [{ id: 'note1', type: 'sticky', x: 10, y: 10, width: 180, height: 140, text: 'before' }] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const editor = container.querySelector('textarea[data-editor="note1"]');
  act(() => setTextareaValue(editor, 'latest text'));
  const originalSetItem = Storage.prototype.setItem;
  const writeFailure = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  act(() => jest.advanceTimersByTime(500));
  expect(container.querySelector('textarea[data-editor="note1"]').value).toBe('latest text');
  writeFailure.mockRestore();
  Storage.prototype.setItem = originalSetItem;
  act(() => container.querySelector('[aria-label="ไปที่รายการบอร์ด"]').click());
  expect(mockNavigate).toHaveBeenCalled();
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items[0].text).toBe('latest text');
  jest.useRealTimers();
});

test('failed Undo keeps pending draft visible and leaves undo/redo controls unchanged', () => {
  jest.useFakeTimers();
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', items: [{ id: 'note1', type: 'sticky', x: 10, y: 10, width: 180, height: 140, text: 'before' }] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  // Add a successful content operation to establish an undo entry.
  act(() => container.querySelector('[aria-label="โพสต์อิท (S)"]').click());
  const addSticky = container.querySelector('.board-sticky-color-btn');
  expect(addSticky).not.toBeNull();
  act(() => addSticky.click());
  const editor = container.querySelector('textarea[data-editor="note1"]');
  act(() => setTextareaValue(editor, 'pending text'));
  act(() => editor.blur());
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  const undo = container.querySelector('[data-testid="board-undo"]');
  const redo = container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]');
  const originalSetItem = Storage.prototype.setItem;
  const writeFailure = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })));
  expect(container.querySelector('textarea[data-editor="note1"]').value).toBe('pending text');
  expect(undo.disabled).toBe(false);
  expect(redo.disabled).toBe(true);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  writeFailure.mockRestore();
  Storage.prototype.setItem = originalSetItem;
  jest.useRealTimers();
});

test('failed comment-pin creation preserves the existing outline drawer', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001' });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  act(() => container.querySelector('[aria-label="ภาพรวมรายการบนบอร์ด"]').click());
  expect(container.querySelector('.board-drawer-title').textContent).toBe('โครงร่างบอร์ด');
  act(() => container.querySelector('[aria-label="ปักหมุดความคิดเห็น (C)"]').click());
  const viewport = container.querySelector('[data-testid="board-viewport"]') || container.querySelector('.board-viewport');
  expect(viewport).not.toBeNull();
  const originalSetItem = Storage.prototype.setItem;
  const writeFailure = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  act(() => dispatchPointer(viewport, 'pointerdown', 100, 100));
  expect(container.querySelector('.board-drawer-title').textContent).toBe('โครงร่างบอร์ด');
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual([]);
  writeFailure.mockRestore();
  Storage.prototype.setItem = originalSetItem;
});

test('failed group drag restores the latest selection before pointer-down', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', items: [
    { id: 'first', type: 'sticky', x: 10, y: 10, width: 100, height: 80, text: 'first' },
    { id: 'second', type: 'sticky', x: 400, y: 10, width: 100, height: 80, text: 'second' },
  ], groups: [{ id: 'group1', title: 'Group', x: 200, y: 200, width: 200, height: 150 }] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const first = container.querySelector('[data-obj-id="first"]');
  const second = container.querySelector('[data-obj-id="second"]');
  const group = container.querySelector('.board-group[data-obj-id="group1"]');

  act(() => { dispatchPointer(first, 'pointerdown', 10, 10); dispatchPointer(window, 'pointerup', 10, 10); });
  expect(container.querySelector('[data-obj-id="first"]').classList.contains('selected')).toBe(true);
  act(() => { dispatchPointer(second, 'pointerdown', 20, 20); dispatchPointer(window, 'pointerup', 20, 20); });
  expect(container.querySelector('[data-obj-id="second"]').classList.contains('selected')).toBe(true);
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);

  const originalSetItem = Storage.prototype.setItem;
  const writeFailure = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  act(() => { dispatchPointer(group, 'pointerdown', 30, 30); dispatchPointer(window, 'pointermove', 70, 65); dispatchPointer(window, 'pointerup', 70, 65); });

  expect(container.querySelector('[data-obj-id="second"]').classList.contains('selected')).toBe(true);
  expect(container.querySelector('[data-obj-id="first"]').classList.contains('selected')).toBe(false);
  expect(container.querySelector('.board-group[data-obj-id="group1"]').classList.contains('selected')).toBe(false);
  const savedBoard = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0];
  expect(savedBoard.items).toEqual(ownerBoard.items);
  expect(savedBoard.groups).toEqual(ownerBoard.groups);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  expect(container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]').disabled).toBe(true);

  writeFailure.mockRestore();
  Storage.prototype.setItem = originalSetItem;
});

test('pointercancel restores the original pan transform, storage, and history; a later pan still commits', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', viewport: { panX: 12, panY: 24, scale: 1.25 } });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const viewport = container.querySelector('.board-viewport');
  const world = () => container.querySelector('.board-world');
  const savedBoard = () => JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0];
  expect(world().style.transform).toBe('translate(12px, 24px) scale(1.25)');

  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true })));
  act(() => dispatchPointer(viewport, 'pointerdown', 100, 100));
  act(() => dispatchPointer(window, 'pointermove', 145, 137));
  expect(world().style.transform).toBe('translate(57px, 61px) scale(1.25)');
  expect(savedBoard().viewport).toEqual({ panX: 57, panY: 61, scale: 1.25 });
  act(() => dispatchPointer(window, 'pointercancel', 145, 137));
  expect(world().style.transform).toBe('translate(12px, 24px) scale(1.25)');
  expect(savedBoard().viewport).toEqual(ownerBoard.viewport);
  expect(savedBoard().items).toEqual(ownerBoard.items);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  expect(container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]').disabled).toBe(true);
  act(() => dispatchPointer(window, 'pointerup', 145, 137));
  expect(savedBoard().viewport).toEqual(ownerBoard.viewport);

  // A fresh pan after cancellation must use its own down coordinates and persist normally.
  const currentViewport = container.querySelector('.board-viewport');
  act(() => dispatchPointer(currentViewport, 'pointerdown', 100, 100));
  act(() => dispatchPointer(window, 'pointermove', 130, 110));
  act(() => dispatchPointer(window, 'pointerup', 130, 110));
  expect(world().style.transform).toBe('translate(42px, 34px) scale(1.25)');
  expect(savedBoard().viewport).toEqual({ panX: 42, panY: 34, scale: 1.25 });
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
});

test('normal pan followed by pointerup persists its final viewport', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001' });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true })));
  const viewport = container.querySelector('.board-viewport');
  act(() => dispatchPointer(viewport, 'pointerdown', 20, 30));
  act(() => dispatchPointer(window, 'pointermove', 65, 70));
  act(() => dispatchPointer(window, 'pointerup', 65, 70));
  expect(container.querySelector('.board-world').style.transform).toBe('translate(45px, 40px) scale(1)');
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].viewport).toEqual({ panX: 45, panY: 40, scale: 1 });
});

test('pointercancel restores item drag state and a later drag still commits normally', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', items: [
    { id: 'first', type: 'sticky', x: 10, y: 10, width: 100, height: 80, text: 'first' },
    { id: 'second', type: 'sticky', x: 200, y: 10, width: 100, height: 80, text: 'second' },
  ] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const first = container.querySelector('[data-obj-id="first"]');
  const second = container.querySelector('[data-obj-id="second"]');
  act(() => { dispatchPointer(first, 'pointerdown', 10, 10); dispatchPointer(window, 'pointerup', 10, 10); });
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);

  // Model separate browser input events so React can commit each event's state update before
  // the next event (a single act block would batch pointermove and pointerup together).
  act(() => dispatchPointer(second, 'pointerdown', 20, 20));
  act(() => dispatchPointer(window, 'pointermove', 55, 48));
  act(() => dispatchPointer(window, 'pointercancel', 55, 48));
  act(() => dispatchPointer(window, 'pointercancel', 55, 48));
  act(() => dispatchPointer(window, 'pointerup', 55, 48));
  expect(container.querySelector('[data-obj-id="first"]').classList.contains('selected')).toBe(true);
  expect(container.querySelector('[data-obj-id="second"]').classList.contains('selected')).toBe(false);
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual(ownerBoard.items);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);

  // Cancellation restores board state and React replaces the rendered item node; start the next
  // physical interaction on the current rendered target rather than the detached pre-cancel node.
  const secondAfterCancel = container.querySelector('[data-obj-id="second"]');
  expect(secondAfterCancel).not.toBeNull();
  act(() => dispatchPointer(secondAfterCancel, 'pointerdown', 20, 20));
  act(() => dispatchPointer(window, 'pointermove', 45, 40));
  act(() => dispatchPointer(window, 'pointerup', 45, 40));
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items.find((item) => item.id === 'second').x).not.toBe(200);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(false);
});

test('pointercancel restores group drag state and does not create history', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', groups: [{ id: 'group1', title: 'Group', x: 100, y: 100, width: 200, height: 150 }] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const group = container.querySelector('.board-group[data-obj-id="group1"]');
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  act(() => {
    dispatchPointer(group, 'pointerdown', 10, 10);
    dispatchPointer(window, 'pointermove', 60, 65);
    dispatchPointer(window, 'pointercancel', 60, 65);
    dispatchPointer(window, 'pointerup', 60, 65);
  });
  expect(container.querySelector('.board-group[data-obj-id="group1"]').style.transform).toBe('translate(100px, 100px)');
  expect(container.querySelector('.board-group[data-obj-id="group1"]').classList.contains('selected')).toBe(false);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  act(() => { dispatchPointer(group, 'pointerdown', 10, 10); dispatchPointer(window, 'pointerup', 10, 10); });
  expect(container.querySelector('.board-group[data-obj-id="group1"]').classList.contains('selected')).toBe(true);
});

test('pointercancel rolls back item resize and allows a subsequent pointer interaction', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', items: [{ id: 'first', type: 'sticky', x: 10, y: 10, width: 100, height: 80, text: 'first' }] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const item = container.querySelector('[data-obj-id="first"]');
  act(() => { dispatchPointer(item, 'pointerdown', 10, 10); dispatchPointer(window, 'pointerup', 10, 10); });
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  const handle = container.querySelector('[data-obj-id="first"] .board-resize-handle');
  act(() => {
    dispatchPointer(handle, 'pointerdown', 10, 10);
    dispatchPointer(window, 'pointermove', 45, 42);
    dispatchPointer(window, 'pointercancel', 45, 42);
    dispatchPointer(window, 'pointerup', 45, 42);
  });
  const saved = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items[0];
  expect(saved.width).toBe(100);
  expect(saved.height).toBe(80);
  expect(container.querySelector('[data-obj-id="first"]').style.width).toBe('100px');
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  act(() => { dispatchPointer(item, 'pointerdown', 10, 10); dispatchPointer(window, 'pointerup', 10, 10); });
  expect(container.querySelector('[data-obj-id="first"]').classList.contains('selected')).toBe(true);
});

test('pointercancel restores marquee selection and leaves later selection interactions functional', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', items: [
    { id: 'first', type: 'sticky', x: 10, y: 10, width: 100, height: 80, text: 'first' },
    { id: 'second', type: 'sticky', x: 200, y: 10, width: 100, height: 80, text: 'second' },
  ] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const first = container.querySelector('[data-obj-id="first"]');
  act(() => dispatchPointer(first, 'pointerdown', 10, 10));
  act(() => dispatchPointer(window, 'pointerup', 10, 10));
  expect(container.querySelector('[data-obj-id="first"]').classList.contains('selected')).toBe(true);
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);

  const viewport = container.querySelector('.board-viewport');
  act(() => dispatchPointer(viewport, 'pointerdown', 0, 0));
  act(() => dispatchPointer(window, 'pointermove', 230, 90));
  expect(container.querySelector('[data-obj-id="second"]').classList.contains('selected')).toBe(true);
  expect(container.querySelector('#marqueeBox').classList.contains('hidden')).toBe(false);
  act(() => dispatchPointer(window, 'pointercancel', 230, 90));
  expect(container.querySelector('[data-obj-id="first"]').classList.contains('selected')).toBe(true);
  expect(container.querySelector('[data-obj-id="second"]').classList.contains('selected')).toBe(false);
  expect(container.querySelector('#marqueeBox').classList.contains('hidden')).toBe(true);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  expect(container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]').disabled).toBe(true);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  act(() => dispatchPointer(window, 'pointerup', 230, 90));
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(container.querySelector('[data-obj-id="first"]').classList.contains('selected')).toBe(true);
  const secondAfterCancel = container.querySelector('[data-obj-id="second"]');
  act(() => dispatchPointer(secondAfterCancel, 'pointerdown', 20, 20));
  expect(container.querySelector('[data-obj-id="second"]').classList.contains('selected')).toBe(true);
});

test('pointercancel discards an unfinished drawing and the next stroke persists', () => {
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001' });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const viewport = container.querySelector('.board-viewport');
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  act(() => container.querySelector('[aria-label="วาดมืออิสระ (P)"]').click());
  act(() => {
    dispatchPointer(viewport, 'pointerdown', 10, 10);
    dispatchPointer(window, 'pointermove', 50, 50);
    dispatchPointer(window, 'pointercancel', 50, 50);
    dispatchPointer(window, 'pointerup', 50, 50);
  });
  expect(container.querySelectorAll('.board-drawing')).toHaveLength(0);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  act(() => {
    dispatchPointer(viewport, 'pointerdown', 10, 10);
    dispatchPointer(window, 'pointermove', 60, 60);
    dispatchPointer(window, 'pointerup', 60, 60);
  });
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toHaveLength(1);
  expect(container.querySelectorAll('.board-drawing')).toHaveLength(1);
});

test('pointercancel restores provisional erasing and a later erase commits normally', () => {
  const stroke = { id: 'stroke1', type: 'drawing', x: 0, y: 0, width: 100, height: 20, points: [[10, 10], [50, 10], [90, 10]], strokeWidth: 4, strokeColor: '#000000' };
  const ownerBoard = board({ id: 'mine', ownerId: 'emp-001', items: [stroke] });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([ownerBoard]));
  mountBoard('mine');
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  act(() => container.querySelector('[aria-label="ยางลบเส้นวาด (E)"]').click());
  const viewport = container.querySelector('.board-viewport');
  act(() => dispatchPointer(viewport, 'pointerdown', 50, 10));
  act(() => dispatchPointer(window, 'pointermove', 50, 10));
  expect(container.querySelectorAll('.board-drawing')).toHaveLength(2);
  act(() => dispatchPointer(window, 'pointercancel', 50, 10));
  expect(container.querySelectorAll('.board-drawing')).toHaveLength(1);
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual([stroke]);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
  expect(container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]').disabled).toBe(true);
  act(() => dispatchPointer(window, 'pointerup', 50, 10));
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);

  const viewportAfterCancel = container.querySelector('.board-viewport');
  act(() => dispatchPointer(viewportAfterCancel, 'pointerdown', 50, 10, { shiftKey: true }));
  act(() => dispatchPointer(window, 'pointermove', 50, 10, { shiftKey: true }));
  expect(container.querySelectorAll('.board-drawing')).toHaveLength(0);
  act(() => dispatchPointer(window, 'pointerup', 50, 10));
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual([]);
  expect(container.querySelectorAll('.board-drawing')).toHaveLength(0);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(false);
});

test('Viewer connector hits, editor focus, and synthetic text changes cannot change selection or content', () => {
  const viewerBoard = board({
    id: 'shared',
    collaborators: [{ userId: 'emp-001', role: 'view' }],
    items: [
      { id: 'shape1', type: 'shape', x: 10, y: 10, width: 100, height: 80, text: 'A' },
      { id: 'shape2', type: 'shape', x: 250, y: 10, width: 100, height: 80, text: 'B' },
      { id: 'note1', type: 'sticky', x: 10, y: 150, width: 180, height: 140, text: 'original' },
    ],
    connectors: [{ id: 'conn1', fromId: 'shape1', toId: 'shape2', kind: 'straightArrow' }],
  });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([viewerBoard]));
  const before = window.localStorage.getItem(BOARD_STORAGE_KEY);
  const writes = jest.spyOn(Storage.prototype, 'setItem');
  mountBoard('shared');
  const hitTarget = container.querySelector('.board-connector-hit');
  expect(hitTarget).not.toBeNull();
  act(() => dispatchPointer(hitTarget, 'pointerdown', 40, 40));
  expect(container.querySelector('.board-connector.selected')).toBeNull();
  expect(container.querySelector('.board-selection-bar')).toBeNull();

  const editor = container.querySelector('textarea[data-editor="note1"]');
  expect(editor.readOnly).toBe(true);
  act(() => editor.focus());
  expect(container.querySelector('.board-selection-bar')).toBeNull();
  setTextareaValue(editor, 'unauthorized edit');
  act(() => editor.dispatchEvent(new Event('change', { bubbles: true })));
  expect(editor.value).toBe('original');
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))).toEqual([viewerBoard]);
  expect(window.localStorage.getItem(BOARD_STORAGE_KEY)).toBe(before);
  expect(writes).not.toHaveBeenCalled();
});

test.each(['mine', 'editor'])('%s retains text editing and connector selection', (boardId) => {
  jest.useFakeTimers();
  const editableBoard = board({
    id: boardId,
    ownerId: boardId === 'mine' ? 'emp-001' : 'emp-008',
    collaborators: boardId === 'editor' ? [{ userId: 'emp-001', role: 'edit' }] : [],
    items: [
      { id: 'shape1', type: 'shape', x: 10, y: 10, width: 100, height: 80, text: 'A' },
      { id: 'shape2', type: 'shape', x: 250, y: 10, width: 100, height: 80, text: 'B' },
      { id: 'note1', type: 'sticky', x: 10, y: 150, width: 180, height: 140, text: 'original' },
    ],
    connectors: [{ id: 'conn1', fromId: 'shape1', toId: 'shape2', kind: 'straightArrow' }],
  });
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([editableBoard]));
  mountBoard(boardId);
  const hitTarget = container.querySelector('.board-connector-hit');
  act(() => dispatchPointer(hitTarget, 'pointerdown', 40, 40));
  expect(container.querySelector('.board-connector.selected')).not.toBeNull();
  const editor = container.querySelector('textarea[data-editor="note1"]');
  expect(editor.readOnly).toBe(false);
  act(() => editor.focus());
  act(() => setTextareaValue(editor, 'edited content'));
  act(() => jest.advanceTimersByTime(500));
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items.find((item) => item.id === 'note1').text).toBe('edited content');
});



test('Eraser success persists and supports undo and redo', () => {
  const original = ownerBoardWithStroke();
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([original]));
  mountBoard('mine');
  act(() => container.querySelector('[aria-label="ยางลบเส้นวาด (E)"]').click());
  const viewport = container.querySelector('.board-viewport');
  act(() => dispatchPointer(viewport, 'pointerdown', 50, 10, { shiftKey: true }));
  act(() => dispatchPointer(window, 'pointermove', 50, 10, { shiftKey: true }));
  act(() => dispatchPointer(window, 'pointerup', 50, 10, { shiftKey: true }));
  const erased = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items;
  expect(erased).toEqual([]);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(false);
  act(() => container.querySelector('[data-testid="board-undo"]').click());
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual(original.items);
  expect(container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]').disabled).toBe(false);
  act(() => container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]').click());
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual([]);
});

test('failed Eraser save restores saved content and does not add history', () => {
  const original = ownerBoardWithStroke();
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([original]));
  mountBoard('mine');
  const originalSetItem = Storage.prototype.setItem;
  const failure = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  try {
    act(() => container.querySelector('[aria-label="ยางลบเส้นวาด (E)"]').click());
    const viewport = container.querySelector('.board-viewport');
    act(() => dispatchPointer(viewport, 'pointerdown', 50, 10, { shiftKey: true }));
    act(() => dispatchPointer(window, 'pointermove', 50, 10, { shiftKey: true }));
    expect(container.querySelectorAll('.board-drawing')).toHaveLength(0);
    act(() => dispatchPointer(window, 'pointerup', 50, 10, { shiftKey: true }));
    expect(container.querySelectorAll('.board-drawing')).toHaveLength(1);
    expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual(original.items);
    expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
    expect(container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]').disabled).toBe(true);
  } finally {
    failure.mockRestore();
    Storage.prototype.setItem = originalSetItem;
  }
});


const ownerBoardWithStroke = () => board({
  id: 'mine', ownerId: 'emp-001',
  items: [{ id: 'stroke1', type: 'drawing', x: 0, y: 0, width: 100, height: 20, points: [[10, 10], [50, 10], [90, 10]], strokeWidth: 4, strokeColor: '#000000' }],
});

test('Eraser misses a drawing when pointer is inside its bounds but away from the stroke', () => {
  const original = ownerBoardWithStroke();
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([original]));
  mountBoard('mine');
  act(() => container.querySelector('[aria-label="ยางลบเส้นวาด (E)"]').click());
  const viewport = container.querySelector('.board-viewport');
  act(() => dispatchPointer(viewport, 'pointerdown', 50, 28));
  act(() => dispatchPointer(window, 'pointermove', 50, 28));
  act(() => dispatchPointer(window, 'pointerup', 50, 28));
  expect(container.querySelectorAll('.board-drawing')).toHaveLength(1);
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual(original.items);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(true);
});

test('Eraser splits a touched stroke, persists unaffected sections, and Undo/Redo restore geometry', () => {
  const original = ownerBoardWithStroke();
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([original]));
  mountBoard('mine');
  act(() => container.querySelector('[aria-label="ยางลบเส้นวาด (E)"]').click());
  const viewport = container.querySelector('.board-viewport');
  act(() => dispatchPointer(viewport, 'pointerdown', 50, 10));
  act(() => dispatchPointer(window, 'pointermove', 50, 10));
  act(() => dispatchPointer(window, 'pointerup', 50, 10));
  const pieces = JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items;
  expect(pieces).toHaveLength(2);
  expect(pieces.map(({ points }) => points)).toEqual([[[10, 10], expect.any(Array)], [expect.any(Array), [90, 10]]]);
  expect(pieces[0].points[1][0]).toBeLessThan(50);
  expect(pieces[1].points[0][0]).toBeGreaterThan(50);
  expect(container.querySelectorAll('.board-drawing')).toHaveLength(2);
  expect(container.querySelector('[data-testid="board-undo"]').disabled).toBe(false);
  act(() => container.querySelector('[data-testid="board-undo"]').click());
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual(original.items);
  act(() => container.querySelector('[aria-label="ทำซ้ำ (Ctrl+Y)"]').click());
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual(pieces);
});

test('Eraser whole-object mode explicitly removes a touched stroke', () => {
  const original = ownerBoardWithStroke();
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([original]));
  mountBoard('mine');
  act(() => container.querySelector('[aria-label="ยางลบเส้นวาด (E)"]').click());
  const viewport = container.querySelector('.board-viewport');
  act(() => dispatchPointer(viewport, 'pointerdown', 50, 10, { shiftKey: true }));
  act(() => dispatchPointer(window, 'pointermove', 50, 10, { shiftKey: true }));
  act(() => dispatchPointer(window, 'pointerup', 50, 10, { shiftKey: true }));
  expect(container.querySelectorAll('.board-drawing')).toHaveLength(0);
  expect(JSON.parse(window.localStorage.getItem(BOARD_STORAGE_KEY))[0].items).toEqual([]);
});
