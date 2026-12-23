import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataContext } from '../context/MockDataContext';
import { BROWSER_VIEW_PREFERENCES_KEY } from '../utils/browserViewPreferences';
import { continueAsGuest, setLoginSession } from '../utils/session';
import Tasks from './Tasks';

window.IS_REACT_ACT_ENVIRONMENT = true;
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: '/tasks', search: '', state: null }),
}));
jest.mock('./project-detail/TaskFormModal', () => () => null);

const contextValue = { tasks: [], projects: [], actorId: 'emp-a', createTask: jest.fn() };
function mount() {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<MockDataContext.Provider value={contextValue}><Tasks /></MockDataContext.Provider>));
  return { container, root };
}
function isList(container) { return container.textContent.includes('ยังไม่มีงานที่คุณรับผิดชอบ'); }
function isKanban(container) { return Boolean(container.querySelector('.kanban-board-wrapper')); }
function switchTo(container, label) {
  const button = Array.from(container.querySelectorAll('.btn-group button')).find((item) => item.textContent.trim() === label);
  act(() => button.click());
}
beforeEach(() => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-a' }));
  window.localStorage.removeItem(BROWSER_VIEW_PREFERENCES_KEY);
});
afterEach(() => { window.sessionStorage.clear(); });

test('uses saved view, reapplies each employee default while mounted, falls back for guests, and keeps manual switching temporary', () => {
  window.localStorage.setItem(BROWSER_VIEW_PREFERENCES_KEY, JSON.stringify({
    'emp-a': { tasks: 'kanban' }, 'emp-b': { tasks: 'list' },
  }));
  const { container, root } = mount();
  try {
    expect(isKanban(container)).toBe(true);
    expect(isList(container)).toBe(false);
    act(() => setLoginSession('emp-b'));
    expect(isList(container)).toBe(true);
    expect(isKanban(container)).toBe(false);
    switchTo(container, 'บอร์ด');
    expect(isKanban(container)).toBe(true);
    expect(JSON.parse(window.localStorage.getItem(BROWSER_VIEW_PREFERENCES_KEY))['emp-b'].tasks).toBe('list');
    act(() => continueAsGuest());
    expect(isList(container)).toBe(true);
    expect(isKanban(container)).toBe(false);
    act(() => setLoginSession('emp-a'));
    expect(isKanban(container)).toBe(true);
  } finally { act(() => root.unmount()); }
});

test.each([
  ['missing preference', null],
  ['invalid preference', JSON.stringify({ 'emp-a': { tasks: 'invalid' } })],
])('falls back to List for %s', (_label, value) => {
  if (value) window.localStorage.setItem(BROWSER_VIEW_PREFERENCES_KEY, value);
  const { container, root } = mount();
  try {
    expect(isList(container)).toBe(true);
    expect(isKanban(container)).toBe(false);
  } finally { act(() => root.unmount()); }
});
