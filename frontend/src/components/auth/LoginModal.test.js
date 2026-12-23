// Covers LoginModal dismissal, remembered login, and logout through the rendered UI.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../../App';
import LoginModal from './LoginModal';
import { login } from '../../services/authService';

jest.mock('../../services/authService', () => ({ login: jest.fn() }));

jest.mock('react-router-dom', () => {
  const React = require('react');
  const renderLink = ({ children, to, end, className, ...props }) => React.createElement(
    'a',
    { href: to, ...props, className: typeof className === 'function' ? className({ isActive: false }) : className },
    children,
  );
  return {
    BrowserRouter: ({ children }) => React.createElement(React.Fragment, null, children),
    Link: renderLink,
    NavLink: renderLink,
    Outlet: () => null,
    Route: ({ element }) => element || null,
    Routes: ({ children }) => React.createElement(React.Fragment, null, children),
    useLocation: () => ({ pathname: '/' }),
  };
});


jest.mock('../../utils/api', () => ({
  useLoad: () => ({ data: [], error: null, loading: false, reload: jest.fn() }),
  api: {
    publicPost: () => Promise.resolve({ token: 'test-token', user: { userid: 'emp-001', employeeId: 'emp-001', name: 'Employee One', role: 'USER' } }),
    get: () => Promise.resolve({ userid: 'emp-001', employeeId: 'emp-001', name: 'Employee One', role: 'USER' }),
    post: () => Promise.resolve({}),
  },
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const REMEMBERED_KEY = 'mecha.remembered';
const SESSION_KEY = 'mecha.session';
const mountedViews = [];
let originalMatchMedia;

function mount(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  const view = {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
      mountedViews.splice(mountedViews.indexOf(view), 1);
    },
  };
  mountedViews.push(view);
  return view;
}

function setInputValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function completeReducedMotionLogin() {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 650));
  });
}

function enableReducedMotion() {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = () => ({ matches: true, addListener: () => {}, removeListener: () => {} });
  return () => {
    window.matchMedia = originalMatchMedia;
  };
}

beforeEach(() => {
  originalMatchMedia = window.matchMedia;
  window.localStorage.clear();
  window.sessionStorage.clear();
  login.mockReset();
});

afterEach(() => {
  mountedViews.slice().forEach((view) => view.unmount());
  window.matchMedia = originalMatchMedia;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

test('manual close removes the remembered record and invokes dismissal', () => {
  window.localStorage.setItem(REMEMBERED_KEY, JSON.stringify({ employeeId: 'emp-001', expiresAt: Date.now() + 1000 }));
  const onDismiss = jest.fn();
  const view = mount(<LoginModal onDismiss={onDismiss} />);

  act(() => view.container.querySelector('.login-close').click());

  expect(window.localStorage.getItem(REMEMBERED_KEY)).toBeNull();
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector('[role="dialog"]')).toBeNull();
  view.unmount();
});

test('Escape removes the remembered record and invokes dismissal', () => {
  window.localStorage.setItem(REMEMBERED_KEY, JSON.stringify({ employeeId: 'emp-001', expiresAt: Date.now() + 1000 }));
  const onDismiss = jest.fn();
  const view = mount(<LoginModal onDismiss={onDismiss} />);

  act(() => {
    view.container.querySelector('[role="dialog"]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });

  expect(window.localStorage.getItem(REMEMBERED_KEY)).toBeNull();
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector('[role="dialog"]')).toBeNull();
  view.unmount();
});

test('successful remembered login keeps only the remembered identity and expiry', async () => {
  const restoreMatchMedia = enableReducedMotion();
  window.history.replaceState({}, '', '/PROJECT-MANAGEMENT/');
  login.mockResolvedValue({ token: `x.${window.btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.x`, user: { userid: 'emp-001', employeeId: 'emp-001', name: 'Alice', role: 'USER' } });
  const view = mount(<App />);

  setInputValue(view.container.querySelector('#login-employee-id'), 'emp-001');
  setInputValue(view.container.querySelector('#login-password'), 'test-password');
  act(() => view.container.querySelector('#login-remember-device').click());
  await act(async () => { view.container.querySelector('.login-submit').click(); await Promise.resolve(); });
  await act(async () => {
    view.container.querySelector('.login-submit').click();
    await new Promise((resolve) => window.setTimeout(resolve, 650));
  });
  const rememberedAfterSubmit = window.localStorage.getItem(REMEMBERED_KEY);
  expect(JSON.parse(rememberedAfterSubmit)).toEqual({
    employeeId: 'emp-001',
    expiresAt: expect.any(Number),
  });

  expect(JSON.parse(window.sessionStorage.getItem(SESSION_KEY))).toMatchObject({ employeeId: 'emp-001', token: 'test-token', user: { userid: 'emp-001' } });
  expect(JSON.parse(window.sessionStorage.getItem(SESSION_KEY))).toMatchObject({ employeeId: 'emp-001', role: 'USER', token: expect.any(String) });
  expect(login).toHaveBeenCalledWith('emp-001', 'test-password');
  expect(window.localStorage.getItem(REMEMBERED_KEY)).toBe(rememberedAfterSubmit);
  expect(window.localStorage.getItem(REMEMBERED_KEY)).not.toContain('password');
  expect(view.container.querySelector('[role="dialog"]')).toBeNull();

  view.unmount();
  restoreMatchMedia();
});

test('invalid credentials show backend error and do not persist authentication', async () => {
  const restoreMatchMedia = enableReducedMotion();
  login.mockRejectedValue(Object.assign(new Error('invalid'), { status: 401 }));
  const view = mount(<LoginModal />);
  setInputValue(view.container.querySelector('#login-employee-id'), 'unknown-user');
  setInputValue(view.container.querySelector('#login-password'), 'wrong-password');
  await act(async () => { view.container.querySelector('.login-submit').click(); await Promise.resolve(); });
  expect(login).toHaveBeenCalledWith('unknown-user', 'wrong-password');
  expect(view.container.querySelector('#login-status').textContent).toContain('ไม่ถูกต้อง');
  expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  view.unmount();
  restoreMatchMedia();
});

test('authenticates a backend Admin even when the ID is absent from mock employee fixtures', async () => {
  const restoreMatchMedia = enableReducedMotion();
  const token = `x.${window.btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.x`;
  login.mockResolvedValue({ token, user: { userid: 'admin', name: 'System Administrator', role: 'ADMIN' } });
  const onLoggedIn = jest.fn();
  const view = mount(<LoginModal onLoggedIn={onLoggedIn} />);

  setInputValue(view.container.querySelector('#login-employee-id'), 'admin');
  setInputValue(view.container.querySelector('#login-password'), 'admin-password');
  await act(async () => {
    view.container.querySelector('.login-submit').click();
    await new Promise((resolve) => window.setTimeout(resolve, 650));
  });

  expect(login).toHaveBeenCalledWith('admin', 'admin-password');
  expect(JSON.parse(window.sessionStorage.getItem(SESSION_KEY))).toMatchObject({
    token,
    employeeId: 'admin',
    role: 'ADMIN',
    user: { userid: 'admin', role: 'ADMIN' },
  });
  expect(onLoggedIn).toHaveBeenCalledWith(expect.objectContaining({ id: 'admin', role: 'ADMIN' }));
  view.unmount();
  restoreMatchMedia();
});

test('logout through the profile menu removes tab and remembered sessions', async () => {
  const restoreMatchMedia = enableReducedMotion();
  login.mockResolvedValue({ token: `x.${window.btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.x`, user: { userid: 'emp-001', employeeId: 'emp-001', name: 'Alice', role: 'USER' } });
  window.history.replaceState({}, '', '/PROJECT-MANAGEMENT/');
  const view = mount(<App />);

  setInputValue(view.container.querySelector('#login-employee-id'), 'emp-001');
  setInputValue(view.container.querySelector('#login-password'), 'test-password');
  act(() => view.container.querySelector('#login-remember-device').click());
  await act(async () => { view.container.querySelector('.login-submit').click(); await Promise.resolve(); });
  await completeReducedMotionLogin();
  await act(async () => {
    view.container.querySelector('.login-submit').click();
    await new Promise((resolve) => window.setTimeout(resolve, 650));
  });

  expect(window.sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
  expect(window.localStorage.getItem(REMEMBERED_KEY)).not.toBeNull();
  act(() => view.container.querySelector('#dropdown-user-profile').click());
  const logout = [...view.container.querySelectorAll('.dropdown-item')]
    .find((item) => item.textContent.includes('ออกจากระบบ'));
  expect(logout).toBeDefined();
  act(() => logout.click());

  expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  expect(window.localStorage.getItem(REMEMBERED_KEY)).toBeNull();
  expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();

  view.unmount();
  restoreMatchMedia();
});
