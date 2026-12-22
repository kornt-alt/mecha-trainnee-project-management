import {
  clearLoginSession,
  getAuthToken,
  getLoginSession,
  hasAuthenticatedEmployee,
  setLoginSession,
} from './session';

const encode = (value) => window.btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const tokenWithExpiry = (expiresAt) => `header.${encode({ exp: expiresAt })}.signature`;
const auth = (expiresAt = Math.floor(Date.now() / 1000) + 3600) => ({
  token: tokenWithExpiry(expiresAt),
  user: { userid: 'user-1', role: 'USER', name: 'Test User' },
});

beforeEach(() => { window.sessionStorage.clear(); window.localStorage.clear(); });
afterEach(() => { window.sessionStorage.clear(); window.localStorage.clear(); });

test('stores JWT and authenticated profile only in sessionStorage', () => {
  const response = auth();
  setLoginSession(response);
  expect(getLoginSession()).toMatchObject({ token: response.token, employeeId: 'user-1', role: 'USER' });
  expect(getAuthToken()).toBe(response.token);
  expect(window.localStorage.length).toBe(0);
});

test('restores the authenticated session from sessionStorage after reload', () => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ ...auth(), employeeId: 'user-1', role: 'USER' }));
  expect(hasAuthenticatedEmployee(getLoginSession())).toBe(true);
});

test('expires and clears invalid or expired JWT sessions', () => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ ...auth(Math.floor(Date.now() / 1000) - 1), employeeId: 'user-1', role: 'USER' }));
  expect(getLoginSession()).toBeNull();
  expect(window.sessionStorage.getItem('mecha.session')).toBeNull();
});

test('logout clears the tab token and refuses legacy employee-only sessions', () => {
  setLoginSession(auth());
  clearLoginSession();
  expect(window.sessionStorage.getItem('mecha.session')).toBeNull();
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'user-1' }));
  expect(getLoginSession()).toBeNull();
});
