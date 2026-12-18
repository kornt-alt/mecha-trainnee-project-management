// Stores optional browser-local initial view defaults for Projects and Tasks.
import { useEffect, useState } from 'react';
import { getLoginSession, useLoginSession, SESSION_CHANGE_EVENT } from './session';

export const BROWSER_VIEW_PREFERENCES_KEY = 'mecha.browser-view-preferences.v1';
export const PROJECT_VIEW_DEFAULTS = Object.freeze({ CARD: 'card', TABLE: 'table' });
export const TASK_VIEW_DEFAULTS = Object.freeze({ LIST: 'list', KANBAN: 'kanban' });
const CHANGE_EVENT = 'mecha-browser-view-preferences-change';

const defaults = Object.freeze({ projects: PROJECT_VIEW_DEFAULTS.CARD, tasks: TASK_VIEW_DEFAULTS.LIST });

function readStore() {
  try {
    const value = JSON.parse(window.localStorage.getItem(BROWSER_VIEW_PREFERENCES_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function employeePreferences(store = readStore()) {
  const employeeId = getLoginSession()?.employeeId;
  return employeeId ? store[String(employeeId)] || {} : {};
}

function readPreference(key, validValues) {
  const value = employeePreferences()[key];
  return validValues.includes(value) ? value : defaults[key];
}

export function getBrowserViewPreferences() {
  return {
    projects: readPreference('projects', Object.values(PROJECT_VIEW_DEFAULTS)),
    tasks: readPreference('tasks', Object.values(TASK_VIEW_DEFAULTS)),
  };
}

export function getProjectsDefaultView() {
  return readPreference('projects', Object.values(PROJECT_VIEW_DEFAULTS));
}

export function getTasksDefaultView() {
  return readPreference('tasks', Object.values(TASK_VIEW_DEFAULTS));
}

export function setBrowserViewPreference(key, value) {
  const validValues = key === 'projects' ? Object.values(PROJECT_VIEW_DEFAULTS)
    : key === 'tasks' ? Object.values(TASK_VIEW_DEFAULTS) : [];
  if (!validValues.includes(value)) return false;
  try {
    const store = readStore();
    const employeeId = getLoginSession()?.employeeId;
    if (!employeeId) return false;
    const id = String(employeeId);
    store[id] = { ...(store[id] || {}), [key]: value };
    window.localStorage.setItem(BROWSER_VIEW_PREFERENCES_KEY, JSON.stringify(store));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return true;
}

export function useBrowserViewPreferences() {
  const session = useLoginSession();
  const employeeId = session?.employeeId ? String(session.employeeId) : null;
  const [preferences, setPreferences] = useState(getBrowserViewPreferences);
  useEffect(() => {
    const sync = () => setPreferences(getBrowserViewPreferences());
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    window.addEventListener(SESSION_CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
      window.removeEventListener(SESSION_CHANGE_EVENT, sync);
    };
  }, [employeeId]);
  useEffect(() => {
    setPreferences(getBrowserViewPreferences());
  }, [employeeId]);
  return [preferences, setBrowserViewPreference];
}
