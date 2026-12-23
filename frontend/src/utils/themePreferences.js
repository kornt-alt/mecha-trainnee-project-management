// Stores employee-scoped appearance themes and applies the active palette to the document root.
import { useEffect, useState } from 'react';
import { getLoginSession, getRememberedSession, useLoginSession } from './session';

export const THEME_PREFERENCE_STORAGE_KEY = 'mecha.personal-themes.v1';
export const THEMES = Object.freeze({ MECHA_BLUE: 'mecha-blue', MECHA_VIOLET: 'mecha-violet' });
export const DEFAULT_THEME = THEMES.MECHA_BLUE;
const THEME_CHANGE_EVENT = 'mecha-theme-preference-change';

function readStore() {
  try {
    const value = JSON.parse(window.localStorage.getItem(THEME_PREFERENCE_STORAGE_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function getEmployeeTheme(employeeId) {
  if (!employeeId) return DEFAULT_THEME;
  const theme = readStore()[String(employeeId)]?.theme;
  return Object.values(THEMES).includes(theme) ? theme : DEFAULT_THEME;
}

export function applyTheme(theme) {
  const validTheme = Object.values(THEMES).includes(theme) ? theme : DEFAULT_THEME;
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.theme = validTheme;
  }
  return validTheme;
}

export function setEmployeeTheme(employeeId, theme) {
  if (!employeeId || !Object.values(THEMES).includes(theme)) return false;
  try {
    const store = readStore();
    store[String(employeeId)] = { ...(store[String(employeeId)] || {}), theme };
    window.localStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    applyTheme(DEFAULT_THEME);
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
    return false;
  }
  applyTheme(theme);
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  return true;
}

export function initializeTheme(employeeId) {
  const session = getLoginSession();
  const activeEmployeeId = employeeId !== undefined
    ? employeeId
    : session ? session.employeeId : getRememberedSession()?.employeeId;
  return applyTheme(getEmployeeTheme(activeEmployeeId));
}

export function useEmployeeTheme() {
  const session = useLoginSession();
  const employeeId = session
    ? (session.employeeId ? String(session.employeeId) : null)
    : getRememberedSession()?.employeeId || null;
  const [theme, setTheme] = useState(() => getEmployeeTheme(employeeId));

  useEffect(() => {
    const sync = () => setTheme(getEmployeeTheme(employeeId));
    sync();
    window.addEventListener(THEME_CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [employeeId]);

  useEffect(() => { applyTheme(theme); }, [theme]);

  return [theme, (nextTheme) => {
    if (!employeeId) return false;
    return setEmployeeTheme(employeeId, nextTheme);
  }];
}
