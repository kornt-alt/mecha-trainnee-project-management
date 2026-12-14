import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import Settings from './Settings';
import { DATE_PREFERENCE_STORAGE_KEY } from '../utils/datePreferences';

function mount() {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Settings />));
  return { container, root };
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.removeItem(DATE_PREFERENCE_STORAGE_KEY);
  window.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => { delete window.IS_REACT_ACT_ENVIRONMENT; });

test('shows sign-in-required state to guests and does not use a fallback employee identity', () => {
  const { container, root } = mount();
  try {
    expect(container.textContent).toContain('กรุณาเข้าสู่ระบบ');
    expect(window.localStorage.getItem(DATE_PREFERENCE_STORAGE_KEY)).toBeNull();
  } finally { act(() => root.unmount()); }
});

test.each(['emp-001', 'emp-009'])('allows any authenticated employee role to set their preference (%s)', (employeeId) => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId }));
  const { container, root } = mount();
  try {
    const selector = container.querySelector('input[name="date-format"][value="numeric"]');
    act(() => {
      selector.checked = true;
      selector.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(JSON.parse(window.localStorage.getItem(DATE_PREFERENCE_STORAGE_KEY))[employeeId].dateFormat).toBe('numeric');
    expect(container.textContent).toContain('Coming Soon');
    expect(container.textContent).toContain('Thai Short Date');
  } finally { act(() => root.unmount()); }
});
