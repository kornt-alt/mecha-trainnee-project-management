import {
  BROWSER_VIEW_PREFERENCES_KEY, getBrowserViewPreferences, getProjectsDefaultView,
  getTasksDefaultView, PROJECT_VIEW_DEFAULTS, setBrowserViewPreference, TASK_VIEW_DEFAULTS,
} from './browserViewPreferences';

beforeEach(() => {
  window.localStorage.removeItem(BROWSER_VIEW_PREFERENCES_KEY);
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-a' }));
});
afterEach(() => window.sessionStorage.clear());

test('uses the existing Projects and Tasks defaults when no preferences exist', () => {
  expect(getBrowserViewPreferences()).toEqual({ projects: 'card', tasks: 'list' });
});

test('reads valid values and keeps Projects and Tasks preferences independent', () => {
  expect(setBrowserViewPreference('projects', PROJECT_VIEW_DEFAULTS.TABLE)).toBe(true);
  expect(getProjectsDefaultView()).toBe('table');
  expect(getTasksDefaultView()).toBe('list');
  expect(setBrowserViewPreference('tasks', TASK_VIEW_DEFAULTS.KANBAN)).toBe(true);
  expect(getBrowserViewPreferences()).toEqual({ projects: 'table', tasks: 'kanban' });
});

test('falls back safely for invalid values and malformed JSON', () => {
  window.localStorage.setItem(BROWSER_VIEW_PREFERENCES_KEY, JSON.stringify({ 'emp-a': { projects: 'bad', tasks: 'bad' } }));
  expect(getBrowserViewPreferences()).toEqual({ projects: 'card', tasks: 'list' });
  window.localStorage.setItem(BROWSER_VIEW_PREFERENCES_KEY, '{bad json');
  expect(getBrowserViewPreferences()).toEqual({ projects: 'card', tasks: 'list' });
  expect(setBrowserViewPreference('projects', 'bad')).toBe(false);
});

test('isolates browser-local defaults by employee and does not persist for guests', () => {
  setBrowserViewPreference('projects', 'table');
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-b' }));
  expect(getProjectsDefaultView()).toBe('card');
  expect(setBrowserViewPreference('tasks', 'kanban')).toBe(true);
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ guest: true }));
  expect(getTasksDefaultView()).toBe('list');
  expect(setBrowserViewPreference('tasks', 'kanban')).toBe(false);
});

test('handles unavailable storage without throwing', () => {
  const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(getProjectsDefaultView()).toBe('card');
  getItem.mockRestore();
  const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(setBrowserViewPreference('tasks', 'kanban')).toBe(false);
  setItem.mockRestore();
});

test('notifies same-tab subscribers and supports native cross-tab storage updates', () => {
  const listener = jest.fn();
  window.addEventListener('mecha-browser-view-preferences-change', listener);
  setBrowserViewPreference('projects', 'table');
  expect(listener).toHaveBeenCalledTimes(1);
  window.removeEventListener('mecha-browser-view-preferences-change', listener);
});

test('preference hook refreshes for employee and guest session changes and cleans up listeners', () => {
  const React = require('react');
  const { act } = React;
  const { createRoot } = require('react-dom/client');
  const { setLoginSession, continueAsGuest } = require('./session');
  const { useBrowserViewPreferences } = require('./browserViewPreferences');
  let latest;
  function Probe() { latest = useBrowserViewPreferences()[0]; return null; }
  setBrowserViewPreference('projects', 'table');
  setBrowserViewPreference('tasks', 'kanban');
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(React.createElement(Probe)));
  expect(latest).toEqual({ projects: 'table', tasks: 'kanban' });
  window.localStorage.setItem(BROWSER_VIEW_PREFERENCES_KEY, JSON.stringify({ 'emp-a': { projects: 'card', tasks: 'kanban' } }));
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: BROWSER_VIEW_PREFERENCES_KEY })));
  expect(latest).toEqual({ projects: 'card', tasks: 'kanban' });
  act(() => setLoginSession('emp-b'));
  expect(latest).toEqual({ projects: 'card', tasks: 'list' });
  act(() => continueAsGuest());
  expect(latest).toEqual({ projects: 'card', tasks: 'list' });
  act(() => setLoginSession('emp-a'));
  expect(latest).toEqual({ projects: 'card', tasks: 'kanban' });
  const remove = jest.spyOn(window, 'removeEventListener');
  act(() => root.unmount());
  expect(remove).toHaveBeenCalledWith('mecha-browser-view-preferences-change', expect.any(Function));
  expect(remove).toHaveBeenCalledWith('storage', expect.any(Function));
  expect(remove).toHaveBeenCalledWith('mecha-session-change', expect.any(Function));
  remove.mockRestore();
  delete window.IS_REACT_ACT_ENVIRONMENT;
});
