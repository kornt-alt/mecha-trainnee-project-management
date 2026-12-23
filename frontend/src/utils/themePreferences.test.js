// Verifies safe employee-scoped theme preference storage and document synchronization.
import {
  applyTheme, DEFAULT_THEME, getEmployeeTheme, initializeTheme, setEmployeeTheme,
  THEMES, THEME_PREFERENCE_STORAGE_KEY,
} from './themePreferences';

beforeEach(() => {
  window.localStorage.removeItem(THEME_PREFERENCE_STORAGE_KEY);
  delete document.documentElement.dataset.theme;
});

test('defaults missing preferences and guests to MECHA blue', () => {
  expect(getEmployeeTheme('emp-a')).toBe(DEFAULT_THEME);
  expect(getEmployeeTheme(null)).toBe(DEFAULT_THEME);
  expect(initializeTheme('emp-a')).toBe(THEMES.MECHA_BLUE);
  expect(document.documentElement.dataset.theme).toBe(THEMES.MECHA_BLUE);
});

test('validates stored themes and safely falls back for malformed or inaccessible storage', () => {
  window.localStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, JSON.stringify({ 'emp-a': { theme: 'unknown' } }));
  expect(getEmployeeTheme('emp-a')).toBe(DEFAULT_THEME);
  window.localStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, '{bad json');
  expect(getEmployeeTheme('emp-a')).toBe(DEFAULT_THEME);
  const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(getEmployeeTheme('emp-a')).toBe(DEFAULT_THEME);
  getItem.mockRestore();
  const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(setEmployeeTheme('emp-a', THEMES.MECHA_VIOLET)).toBe(false);
  expect(document.documentElement.dataset.theme).toBe(DEFAULT_THEME);
  setItem.mockRestore();
});

test('persists selected themes per employee and rejects invalid values', () => {
  expect(setEmployeeTheme('emp-a', THEMES.MECHA_VIOLET)).toBe(true);
  expect(getEmployeeTheme('emp-a')).toBe(THEMES.MECHA_VIOLET);
  expect(getEmployeeTheme('emp-b')).toBe(DEFAULT_THEME);
  expect(setEmployeeTheme('emp-a', 'unknown')).toBe(false);
  expect(JSON.parse(window.localStorage.getItem(THEME_PREFERENCE_STORAGE_KEY))['emp-a'].theme).toBe(THEMES.MECHA_VIOLET);
});

test('applies valid palettes and coerces invalid palettes to the default', () => {
  expect(applyTheme(THEMES.MECHA_VIOLET)).toBe(THEMES.MECHA_VIOLET);
  expect(document.documentElement.dataset.theme).toBe(THEMES.MECHA_VIOLET);
  expect(applyTheme('unknown')).toBe(DEFAULT_THEME);
  expect(document.documentElement.dataset.theme).toBe(DEFAULT_THEME);
});

test('initializes from the saved employee theme before the app renders', () => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-a' }));
  window.localStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, JSON.stringify({ 'emp-a': { theme: THEMES.MECHA_VIOLET } }));
  expect(initializeTheme()).toBe(THEMES.MECHA_VIOLET);
  expect(document.documentElement.dataset.theme).toBe(THEMES.MECHA_VIOLET);
});


test('guest session takes precedence over a remembered employee theme at startup', () => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ guest: true }));
  window.localStorage.setItem('mecha.remembered', JSON.stringify({ employeeId: 'emp-a', expiresAt: Date.now() + 10000 }));
  window.localStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, JSON.stringify({ 'emp-a': { theme: THEMES.MECHA_VIOLET } }));
  expect(initializeTheme()).toBe(DEFAULT_THEME);
  expect(document.documentElement.dataset.theme).toBe(DEFAULT_THEME);
});
