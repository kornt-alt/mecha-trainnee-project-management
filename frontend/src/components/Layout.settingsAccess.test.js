// Verifies that regular employees can navigate to Settings while guests cannot see its sidebar link.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import Layout from './Layout';
import Settings from './Settings';
import { MockDataProvider } from '../context/MockDataContext';
import { NotificationCenterProvider } from '../context/NotificationCenterContext';

jest.mock('react-router-dom', () => {
  const ReactModule = require('react');
  return {
    NavLink: ({ to, children, end, className }) => ReactModule.createElement('a', {
      href: to,
      className: typeof className === 'function' ? className({ isActive: to === '/settings' }) : className,
      'data-end': end ? 'true' : undefined,
    }, children),
    Link: ({ to, children, ...props }) => ReactModule.createElement('a', { href: to, ...props }, children),
    Outlet: () => null,
    useLocation: () => ({ pathname: '/settings' }),
  };
});

function mount(session) {
  window.sessionStorage.clear();
  if (session) window.sessionStorage.setItem('mecha.session', JSON.stringify(session));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(
    <NotificationCenterProvider>
      <MockDataProvider>
        <>
          <Layout />
          <Settings />
        </>
      </MockDataProvider>
    </NotificationCenterProvider>,
  ));
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); window.IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(() => { delete window.IS_REACT_ACT_ENVIRONMENT; window.localStorage.clear(); window.sessionStorage.clear(); });

test('regular authenticated employee sees Settings navigation and can open personal settings', () => {
  const view = mount({ employeeId: 'emp-001' });
  try {
    const link = view.container.querySelector('.app-nav a[href="/settings"]');
    expect(link).not.toBeNull();
    expect(view.container.textContent).toContain('การตั้งค่าส่วนบุคคล');
    expect(view.container.querySelector('input[name="date-format"]')).not.toBeNull();
  } finally { view.unmount(); }
});

test('guest cannot see Settings in the sidebar and direct route shows sign-in guidance', () => {
  const view = mount({ guest: true });
  try {
    expect(view.container.querySelector('.app-nav a[href="/settings"]')).toBeNull();
    expect(view.container.textContent).toContain('กรุณาเข้าสู่ระบบ');
  } finally { view.unmount(); }
});
