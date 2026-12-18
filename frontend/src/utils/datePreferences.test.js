import {
  DATE_FORMATS, DATE_PREFERENCE_STORAGE_KEY, DEFAULT_DATE_FORMAT,
  formatDateDisplay, getEmployeeDateFormat, setEmployeeDateFormat,
} from './datePreferences';

beforeEach(() => window.localStorage.removeItem(DATE_PREFERENCE_STORAGE_KEY));

test('formats a valid day in Thai abbreviated and numeric Buddhist Era forms', () => {
  expect(formatDateDisplay('2026-12-14')).toBe('14 ธ.ค. 2569');
  expect(formatDateDisplay('2026-12-14', DATE_FORMATS.NUMERIC)).toBe('14/12/2569');
});

test('validates leap days and impossible calendar dates', () => {
  expect(formatDateDisplay('2024-02-29')).toBe('29 ก.พ. 2567');
  expect(formatDateDisplay('2025-02-29')).toBe('—');
  expect(formatDateDisplay('2026-04-31')).toBe('—');
  expect(formatDateDisplay('2026-13-01')).toBe('—');
});

test('uses missing and malformed date fallbacks and keeps ISO key timezone independent', () => {
  expect(formatDateDisplay('')).toBe('—');
  expect(formatDateDisplay('not-a-date', DATE_FORMATS.NUMERIC, '-')).toBe('-');
  expect(formatDateDisplay('2026-01-01', DATE_FORMATS.NUMERIC)).toBe('01/01/2569');
});

test('persists preferences separately by employee and defaults for unknown values', () => {
  expect(getEmployeeDateFormat('emp-a')).toBe(DEFAULT_DATE_FORMAT);
  setEmployeeDateFormat('emp-a', DATE_FORMATS.NUMERIC);
  expect(getEmployeeDateFormat('emp-a')).toBe(DATE_FORMATS.NUMERIC);
  expect(getEmployeeDateFormat('emp-b')).toBe(DEFAULT_DATE_FORMAT);
  window.localStorage.setItem(DATE_PREFERENCE_STORAGE_KEY, JSON.stringify({ 'emp-a': { dateFormat: 'unknown' } }));
  expect(getEmployeeDateFormat('emp-a')).toBe(DEFAULT_DATE_FORMAT);
});

test('handles malformed and inaccessible storage safely', () => {
  window.localStorage.setItem(DATE_PREFERENCE_STORAGE_KEY, '{bad json');
  expect(getEmployeeDateFormat('emp-a')).toBe(DEFAULT_DATE_FORMAT);
  const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(getEmployeeDateFormat('emp-a')).toBe(DEFAULT_DATE_FORMAT);
  getItem.mockRestore();
  const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(setEmployeeDateFormat('emp-a', DATE_FORMATS.NUMERIC)).toBe(false);
  setItem.mockRestore();
});
