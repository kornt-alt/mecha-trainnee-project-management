import { api } from './api';
import { clearLoginSession, getLoginSession, setLoginSession } from './session';

const token = `x.${window.btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.x`;

beforeEach(() => { window.sessionStorage.clear(); global.fetch = jest.fn(); });
afterEach(() => { window.sessionStorage.clear(); jest.restoreAllMocks(); });

test('attaches the session JWT as a bearer header', async () => {
  setLoginSession({ token, user: { userid: 'user-1', role: 'USER' } });
  global.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  await api.get('/telegram/bot');
  expect(global.fetch.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${token}`);
});

test('clears expired authentication on unauthorized responses', async () => {
  setLoginSession({ token, user: { userid: 'user-1', role: 'USER' } });
  global.fetch.mockResolvedValue({ ok: false, status: 401, statusText: 'Unauthorized', json: async () => ({ error: 'unauthorized' }) });
  await expect(api.get('/telegram/link')).rejects.toMatchObject({ status: 401 });
  expect(getLoginSession()).toBeNull();
});

test('does not attach an employee ID as an authorization substitute', async () => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'user-1' }));
  global.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  await api.get('/telegram/bot');
  expect(global.fetch.mock.calls[0][1].headers.Authorization).toBeUndefined();
  clearLoginSession();
});
