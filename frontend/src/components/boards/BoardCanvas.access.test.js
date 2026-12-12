// frontend/src/components/boards/BoardCanvas.access.test.js — Regression: opening a board by direct URL
// (/boards/:boardId) must apply the same visibility rule (canViewBoard) as the overview and the project
// panel. A private board owned by someone else resolves to the "not found" surface instead of opening,
// while the owner, a listed collaborator, and any visitor (public board) still load the canvas.
// Blocking is read-only: storage must be left exactly as it was.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import BoardCanvas from './BoardCanvas';
import { BOARD_STORAGE_KEY } from '../../utils/boardStore';

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/boards/route-target', state: null }),
  useNavigate: () => jest.fn(),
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
  board({ id: 'shared', title: 'Shared board', collaborators: [{ userId: 'emp-001' }] }),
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

beforeEach(() => {
  previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify(BOARDS));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  window.localStorage.clear();
});

test.each([
  ['mine', 'Owner board'],
  ['shared', 'Shared board'],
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
