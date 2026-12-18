import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import Settings from './Settings';
import { BROWSER_VIEW_PREFERENCES_KEY, setBrowserViewPreference } from '../utils/browserViewPreferences';
import { DATE_PREFERENCE_STORAGE_KEY } from '../utils/datePreferences';
import { THEME_PREFERENCE_STORAGE_KEY } from '../utils/themePreferences';

beforeEach(() => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-settings' }));
  window.localStorage.removeItem(BROWSER_VIEW_PREFERENCES_KEY);
  window.localStorage.removeItem(DATE_PREFERENCE_STORAGE_KEY);
  window.localStorage.removeItem(THEME_PREFERENCE_STORAGE_KEY);
  window.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => { window.sessionStorage.clear(); delete window.IS_REACT_ACT_ENVIRONMENT; });

test('shows independent accessible defaults and persists Settings selection without changing date or theme settings', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Settings />));
  try {
    expect(container.querySelector('[role="radiogroup"][aria-labelledby="projects-view-default-label"]')).not.toBeNull();
    expect(container.querySelector('[role="radiogroup"][aria-labelledby="tasks-view-default-label"]')).not.toBeNull();
    expect(container.querySelector('#projects-default-card').checked).toBe(true);
    expect(container.querySelector('#tasks-default-list').checked).toBe(true);
    expect(container.textContent).toContain('บันทึกแยกตามพนักงานในเบราว์เซอร์นี้ ไม่ซิงก์ข้ามอุปกรณ์หรือโปรไฟล์เบราว์เซอร์');
    act(() => container.querySelector('#projects-default-table').click());
    act(() => container.querySelector('#tasks-default-kanban').click());
    expect(JSON.parse(window.localStorage.getItem(BROWSER_VIEW_PREFERENCES_KEY))).toEqual({ 'emp-settings': { projects: 'table', tasks: 'kanban' } });
    expect(window.localStorage.getItem(DATE_PREFERENCE_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(THEME_PREFERENCE_STORAGE_KEY)).toBeNull();
  } finally { act(() => root.unmount()); }
});


test('refreshes preference controls when the active employee changes without unmounting', () => {
  const { setLoginSession } = require('../utils/session');
  setBrowserViewPreference('projects', 'table');
  setBrowserViewPreference('tasks', 'kanban');
  window.localStorage.setItem(BROWSER_VIEW_PREFERENCES_KEY, JSON.stringify({
    'emp-settings': { projects: 'table', tasks: 'kanban' },
    'emp-b': { projects: 'card', tasks: 'list' },
  }));
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Settings />));
  try {
    expect(container.querySelector('#projects-default-table').checked).toBe(true);
    expect(container.querySelector('#tasks-default-kanban').checked).toBe(true);
    act(() => setLoginSession('emp-b'));
    expect(container.querySelector('#projects-default-card').checked).toBe(true);
    expect(container.querySelector('#tasks-default-list').checked).toBe(true);
    act(() => container.querySelector('#projects-default-table').click());
    const saved = JSON.parse(window.localStorage.getItem(BROWSER_VIEW_PREFERENCES_KEY));
    expect(saved['emp-settings']).toEqual({ projects: 'table', tasks: 'kanban' });
    expect(saved['emp-b'].projects).toBe('table');
  } finally { act(() => root.unmount()); }
});
