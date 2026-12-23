// Covers LoginModal dismissal, remembered login, and logout through the rendered UI.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../../App';
import LoginModal from './LoginModal';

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
  const view = mount(<App />);

  setInputValue(view.container.querySelector('#login-employee-id'), 'emp-001');
  setInputValue(view.container.querySelector('#login-password'), 'test-password');
  act(() => view.container.querySelector('#login-remember-device').click());
  await act(async () => { view.container.querySelector('.login-submit').click(); await Promise.resolve(); });
  const rememberedAfterSubmit = window.localStorage.getItem(REMEMBERED_KEY);
  expect(JSON.parse(rememberedAfterSubmit)).toEqual({
    employeeId: 'emp-001',
    expiresAt: expect.any(Number),
  });
  await completeReducedMotionLogin();

  expect(JSON.parse(window.sessionStorage.getItem(SESSION_KEY))).toMatchObject({ employeeId: 'emp-001', token: 'test-token', user: { userid: 'emp-001' } });
  expect(window.localStorage.getItem(REMEMBERED_KEY)).toBe(rememberedAfterSubmit);
  expect(window.localStorage.getItem(REMEMBERED_KEY)).not.toContain('password');
  expect(view.container.querySelector('[role="dialog"]')).toBeNull();

  view.unmount();
  restoreMatchMedia();
});

test('logout through the profile menu removes tab and remembered sessions', async () => {
  const restoreMatchMedia = enableReducedMotion();
  window.history.replaceState({}, '', '/PROJECT-MANAGEMENT/');
  const view = mount(<App />);

  setInputValue(view.container.querySelector('#login-employee-id'), 'emp-001');
  setInputValue(view.container.querySelector('#login-password'), 'test-password');
  act(() => view.container.querySelector('#login-remember-device').click());
  await act(async () => { view.container.querySelector('.login-submit').click(); await Promise.resolve(); });
  await completeReducedMotionLogin();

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
