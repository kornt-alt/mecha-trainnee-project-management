// Stores per-employee date display preferences and formats ISO date-only keys without timezone conversion.
import { useEffect, useState } from 'react';
import { useLoginSession } from './session';

export const DATE_PREFERENCE_STORAGE_KEY = 'mecha.personal-preferences.v1';
export const DATE_FORMATS = Object.freeze({ THAI_ABBREVIATED: 'thai-abbreviated', NUMERIC: 'numeric' });
export const DEFAULT_DATE_FORMAT = DATE_FORMATS.THAI_ABBREVIATED;
const CHANGE_EVENT = 'mecha-date-preference-change';

function readStore() {
  try {
    const value = JSON.parse(window.localStorage.getItem(DATE_PREFERENCE_STORAGE_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function getEmployeeDateFormat(employeeId) {
  if (!employeeId) return DEFAULT_DATE_FORMAT;
  const format = readStore()[String(employeeId)]?.dateFormat;
  return Object.values(DATE_FORMATS).includes(format) ? format : DEFAULT_DATE_FORMAT;
}

export function setEmployeeDateFormat(employeeId, dateFormat) {
  if (!employeeId || !Object.values(DATE_FORMATS).includes(dateFormat)) return false;
  try {
    const store = readStore();
    store[String(employeeId)] = { ...(store[String(employeeId)] || {}), dateFormat };
    window.localStorage.setItem(DATE_PREFERENCE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return true;
}

export function useEmployeeDateFormat() {
  const session = useLoginSession();
  const employeeId = session?.employeeId ? String(session.employeeId) : null;
  const [, setRevision] = useState(0);
  useEffect(() => {
    const sync = () => setRevision((revision) => revision + 1);
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [employeeId]);
  return [getEmployeeDateFormat(employeeId), (nextFormat) => setEmployeeDateFormat(employeeId, nextFormat)];
}

export function formatDateDisplay(value, format = DEFAULT_DATE_FORMAT, fallback = '—') {
  if (value == null || value === '') return fallback;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!match) return fallback;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return fallback;
  const buddhistYear = String(year + 543);
  if (format === DATE_FORMATS.NUMERIC) return `${dayText}/${monthText}/${buddhistYear}`;
  const monthLabel = new Intl.DateTimeFormat('th-TH-u-ca-gregory', { month: 'short', timeZone: 'UTC' }).format(date);
  return `${day} ${monthLabel} ${buddhistYear}`;
}
