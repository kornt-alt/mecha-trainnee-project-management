// frontend/src/App.session.test.js — Regression coverage for App.js remembered-device restore flows.
//
// The router is stubbed because react-router v7's package exports are incompatible with the repo's older Jest
// resolver; the real App effects, session utilities, provider and login modal are still exercised.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { REMEMBERED_KEY, REMEMBERED_TTL_MS } from './utils/session';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-router-dom', () => ({
  BrowserRouter: ({ children }) => <div>{children}</div>,
  Routes: ({ children }) => <div>{children}</div>,
  Route: () => null,
  useNavigate: () => () => {},
  useLocation: () => ({ pathname: '/', state: null }),
  useParams: () => ({}),
  Link: ({ children }) => <a>{children}</a>,
}));

jest.mock('./components/Layout', () => () => (
  <button className="sidebar-profile-btn" type="button">profile</button>
));

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<App />));
  return {
    container,
    unmount() { act(() => root.unmount()); container.remove(); },
  };
}

const flush = async () => { await act(async () => { await Promise.resolve(); }); };

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

test('manual dismissal clears a remembered record and stores a guest tab session', async () => {
  const view = mount();
  await flush();
  // Set the record after the modal is already open — mirrors appending it in a live session.
  window.localStorage.setItem(REMEMBERED_KEY, JSON.stringify({ employeeId: 'emp-009', expiresAt: Date.now() + REMEMBERED_TTL_MS }));
  expect(view.container.querySelector('.login-modal-panel')).not.toBeNull();
  const close = view.container.querySelector('.login-close');
  expect(close).not.toBeNull();
  act(() => close.dispatchEvent(new MouseEvent('click', { bubbles: true })));

  expect(window.localStorage.getItem(REMEMBERED_KEY)).toBeNull();
  expect(JSON.parse(window.sessionStorage.getItem('mecha.session'))).toEqual({ guest: true });
  view.unmount();
});

test('a valid remembered device is restored into an authenticated tab session without consuming its 24h record', async () => {
  const expiresAt = Date.now() + REMEMBERED_TTL_MS - 1000;
  window.localStorage.setItem(REMEMBERED_KEY, JSON.stringify({ employeeId: 'emp-009', expiresAt }));

  const view = mount();
  await flush();

  expect(JSON.parse(window.sessionStorage.getItem('mecha.session'))).toEqual({ employeeId: 'emp-009' });
  expect(JSON.parse(window.localStorage.getItem(REMEMBERED_KEY))).toEqual({ employeeId: 'emp-009', expiresAt });
  expect(view.container.querySelector('.login-modal-panel')).toBeNull();
  view.unmount();
});

test('an expired remembered device is cleared and leaves the login modal open', async () => {
  window.localStorage.setItem(REMEMBERED_KEY, JSON.stringify({ employeeId: 'emp-009', expiresAt: Date.now() - 1000 }));

  const view = mount();
  await flush();

  expect(window.localStorage.getItem(REMEMBERED_KEY)).toBeNull();
  expect(window.sessionStorage.getItem('mecha.session')).toBeNull();
  expect(view.container.querySelector('.login-modal-panel')).not.toBeNull();
  view.unmount();
});
