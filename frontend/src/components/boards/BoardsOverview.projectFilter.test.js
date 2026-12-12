// frontend/src/components/boards/BoardsOverview.projectFilter.test.js — Regression: the project filter
// must normalise ids on both sides before comparing, so a deep link like ?project=" 1 " still matches
// stored projectId "1" (and a clean deep link matches a stored value that carries whitespace).
// Numbers, strings, and whitespace-padded values all resolve to the same filter.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import BoardsOverview from './BoardsOverview';
import { __setSearchParams } from 'react-router-dom';
import { BOARD_STORAGE_KEY } from '../../utils/boardStore';

// Module-level holder lives inside the mock factory (jest.mock factories cannot reference
// out-of-scope helpers), exposed through a setter so each test can deep-link its own URL.
jest.mock('react-router-dom', () => {
  let params = null;
  return {
    __setSearchParams: (init) => { params = init; },
    useNavigate: () => jest.fn(),
    useSearchParams: () => [params],
  };
});

jest.mock('../../context/MockDataContext', () => ({
  useMockData: () => ({
    projects: [{ id: 1, name: 'Project One' }, { id: 5, name: 'Project Five' }],
    actorId: 'emp-001',
  }),
}));

const board = (overrides = {}) => ({
  id: 'board-x',
  title: 'Board',
  visibility: 'private',
  projectId: '',
  ownerId: 'emp-001',
  collaborators: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

let container;
let root;
let previousActEnvironment;

const mountOverview = () => {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  act(() => root.render(<BoardsOverview />));
};

const card = (id) => container.querySelector(`[data-testid="board-card-${id}"]`);
const filterSelect = () => container.querySelector('.boards-project-filter');

beforeEach(() => {
  previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify([
    board({ id: 'clean', title: 'Clean link', projectId: '1' }),
    board({ id: 'padded', title: 'Padded link', projectId: ' 1 ' }),
    board({ id: 'other', title: 'Other project', projectId: '5' }),
  ]));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  window.localStorage.clear();
});

test('a whitespace-padded project deep link filters like the trimmed id', () => {
  // Mirrors decoding `/boards?project=%20%201%20%20`: get('project') returns the padded value.
  __setSearchParams(new URLSearchParams({ project: '  1  ' }));
  mountOverview();
  // Both stored shapes ("1" and " 1 ") match the padded deep link; project 5 stays out.
  expect(card('clean')).not.toBeNull();
  expect(card('padded')).not.toBeNull();
  expect(card('other')).toBeNull();
  // The filter select resolves to the real project instead of the "unavailable" fallback.
  expect(filterSelect().value).toBe('1');
});

test('a clean project deep link matches a stored projectId that carries whitespace', () => {
  __setSearchParams(new URLSearchParams({ project: '1' }));
  mountOverview();
  expect(card('clean')).not.toBeNull();
  expect(card('padded')).not.toBeNull();
  expect(card('other')).toBeNull();
});

test('an unknown project id still filters out every board', () => {
  __setSearchParams(new URLSearchParams({ project: '999' }));
  mountOverview();
  expect(card('clean')).toBeNull();
  expect(card('padded')).toBeNull();
  expect(card('other')).toBeNull();
});
