// Persists personal calendar entries in isolated per-user browser storage.
import { isDateKey } from './companyHolidays';

const EVENT = 'mecha-personal-calendar-change';
export const DEFAULT_PERSONAL_EVENT_COLOR = '#7c3aed';
const keyFor = (userId) => `mecha.personal-calendar.v1.${encodeURIComponent(String(userId || ''))}`;
const makeId = () => `personal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function readPersonalEvents(userId) {
  if (userId === null || userId === undefined || userId === '') return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(keyFor(userId)) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item) => item && typeof item.id === 'string' && isDateKey(item.date)
      && typeof item.title === 'string' && item.title.trim())
      .map((item) => ({ ...item, description: typeof item.description === 'string' ? item.description : '', color: /^#[\da-f]{6}$/i.test(String(item.color || '')) ? item.color : DEFAULT_PERSONAL_EVENT_COLOR }));
  } catch { return []; }
}

function save(userId, events) {
  if (userId === null || userId === undefined || userId === '') return false;
  try {
    window.localStorage.setItem(keyFor(userId), JSON.stringify(events));
    window.dispatchEvent(new Event(EVENT));
    return true;
  } catch { return false; }
}

export function addPersonalEvent(userId, values) {
  if (!isDateKey(values?.date) || !String(values?.title || '').trim() || !/^#[\da-f]{6}$/i.test(String(values?.color || ''))) return null;
  const entry = { id: makeId(), date: values.date, title: String(values.title).trim(), description: String(values.description || '').trim(), color: values.color };
  return save(userId, [...readPersonalEvents(userId), entry]) ? entry : null;
}

export function updatePersonalEvent(userId, id, values) {
  if (!isDateKey(values?.date) || !String(values?.title || '').trim() || !/^#[\da-f]{6}$/i.test(String(values?.color || ''))) return false;
  const events = readPersonalEvents(userId);
  if (!events.some((entry) => entry.id === id)) return false;
  return save(userId, events.map((entry) => entry.id === id ? { ...entry, date: values.date, title: String(values.title).trim(), description: String(values.description || '').trim(), color: values.color } : entry));
}

export function deletePersonalEvent(userId, id) {
  const events = readPersonalEvents(userId);
  if (!events.some((entry) => entry.id === id)) return false;
  return save(userId, events.filter((entry) => entry.id !== id));
}

export function subscribePersonalEvents(callback) {
  window.addEventListener(EVENT, callback);
  window.addEventListener('storage', callback);
  return () => { window.removeEventListener(EVENT, callback); window.removeEventListener('storage', callback); };
}
