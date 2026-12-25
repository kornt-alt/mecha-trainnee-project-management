import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataContext } from '../context/MockDataContext';
import { BROWSER_VIEW_PREFERENCES_KEY } from '../utils/browserViewPreferences';
import { continueAsGuest, setLoginSession } from '../utils/session';
import Projects from './Projects';

window.IS_REACT_ACT_ENVIRONMENT = true;
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: '/projects', state: null, key: 'k1' }),
  Link: ({ children }) => <a href="/projects">{children}</a>,
  Outlet: () => null,
  NavLink: ({ children }) => <a href="/projects">{children}</a>,
}));
jest.mock('../utils/api', () => ({
  api: { get: jest.fn(() => Promise.resolve(null)), post: jest.fn(), patch: jest.fn(), del: jest.fn() },
  useLoad: () => ({ data: null, error: null, loading: false, reload: jest.fn() }),
}));

const project = { id: 1, name: 'Project One', visibility: 'public', sectionIds: ['dept-1'], teamMemberIds: ['emp-008'], managerId: 'emp-008', status: 'in_progress' };
const contextValue = {
  projects: [project], setProjects: jest.fn(), tasks: [], deliverables: [], actorId: 'emp-008',
  access: { canManage: () => false, canDeleteProject: () => false, canCreateProject: false, isAdmin: false, roleIn: () => '', ownsByScope: () => false },
};
function mount() {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<MockDataContext.Provider value={contextValue}><Projects /></MockDataContext.Provider>));
  return { container, root };
}
function selected(container, view) {
  return container.querySelector(`button[aria-label^="มุมมอง${view}"]`).classList.contains('active');
}
beforeEach(() => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-a' }));
  window.localStorage.removeItem(BROWSER_VIEW_PREFERENCES_KEY);
});
afterEach(() => { window.sessionStorage.clear(); });

test('initializes from employee preference, switches on session change, uses guest Card default, and keeps manual changes temporary', () => {
  window.localStorage.setItem(BROWSER_VIEW_PREFERENCES_KEY, JSON.stringify({
    'emp-a': { projects: 'table' }, 'emp-b': { projects: 'card' },
  }));
  const { container, root } = mount();
  try {
    expect(selected(container, 'ตาราง')).toBe(true);
    act(() => setLoginSession('emp-b'));
    expect(selected(container, 'การ์ด')).toBe(true);
    act(() => container.querySelector('button[aria-label^="มุมมองตาราง"]').click());
    expect(selected(container, 'ตาราง')).toBe(true);
    expect(JSON.parse(window.localStorage.getItem(BROWSER_VIEW_PREFERENCES_KEY))['emp-b'].projects).toBe('card');
    act(() => continueAsGuest());
    expect(selected(container, 'การ์ด')).toBe(true);
  } finally { act(() => root.unmount()); }
});
