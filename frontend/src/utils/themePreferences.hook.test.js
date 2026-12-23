// Verifies immediate theme updates, guest fallback, account switching, and cross-tab synchronization.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { continueAsGuest, setLoginSession } from './session';
import {
  DEFAULT_THEME, setEmployeeTheme, THEMES, THEME_PREFERENCE_STORAGE_KEY, useEmployeeTheme,
} from './themePreferences';

function ThemeProbe() {
  const [theme, setTheme] = useEmployeeTheme();
  return <div>
    <output data-testid="theme">{theme}</output>
    <button type="button" onClick={() => setTheme(THEMES.MECHA_VIOLET)}>select violet</button>
    <button type="button" onClick={() => setTheme(THEMES.MECHA_BLUE)}>select blue</button>
  </div>;
}

function mount(session) {
  window.sessionStorage.clear();
  if (session) window.sessionStorage.setItem('mecha.session', JSON.stringify(session));
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<ThemeProbe />));
  return { container, unmount: () => act(() => root.unmount()) };
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  delete document.documentElement.dataset.theme;
  window.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  delete window.IS_REACT_ACT_ENVIRONMENT;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

test('changes the document palette and preference immediately in the same tab', () => {
  const view = mount({ employeeId: 'emp-a' });
  try {
    act(() => view.container.querySelector('button').click());
    expect(view.container.querySelector('[data-testid="theme"]').textContent).toBe(THEMES.MECHA_VIOLET);
    expect(document.documentElement.dataset.theme).toBe(THEMES.MECHA_VIOLET);
    expect(JSON.parse(window.localStorage.getItem(THEME_PREFERENCE_STORAGE_KEY))['emp-a'].theme).toBe(THEMES.MECHA_VIOLET);
  } finally { view.unmount(); }
});

test('updates from a cross-tab storage event', () => {
  const view = mount({ employeeId: 'emp-a' });
  try {
    window.localStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, JSON.stringify({ 'emp-a': { theme: THEMES.MECHA_VIOLET } }));
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: THEME_PREFERENCE_STORAGE_KEY })));
    expect(view.container.querySelector('[data-testid="theme"]').textContent).toBe(THEMES.MECHA_VIOLET);
    expect(document.documentElement.dataset.theme).toBe(THEMES.MECHA_VIOLET);
  } finally { view.unmount(); }
});

test('switches employee preference with the session and restores the default for guests', () => {
  setEmployeeTheme('emp-a', THEMES.MECHA_VIOLET);
  const view = mount({ employeeId: 'emp-a' });
  try {
    expect(view.container.querySelector('[data-testid="theme"]').textContent).toBe(THEMES.MECHA_VIOLET);
    act(() => setLoginSession('emp-b'));
    expect(view.container.querySelector('[data-testid="theme"]').textContent).toBe(DEFAULT_THEME);
    expect(document.documentElement.dataset.theme).toBe(DEFAULT_THEME);
    act(() => continueAsGuest());
    expect(view.container.querySelector('[data-testid="theme"]').textContent).toBe(DEFAULT_THEME);
  } finally { view.unmount(); }
});

test('does not persist a theme for a guest', () => {
  const view = mount({ guest: true });
  try {
    act(() => view.container.querySelector('button').click());
    expect(window.localStorage.getItem(THEME_PREFERENCE_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.theme).toBe(DEFAULT_THEME);
  } finally { view.unmount(); }
});
