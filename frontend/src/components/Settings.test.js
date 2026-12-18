import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import Settings from './Settings';
import { DATE_PREFERENCE_STORAGE_KEY } from '../utils/datePreferences';
import { THEMES, THEME_PREFERENCE_STORAGE_KEY } from '../utils/themePreferences';

function mount() {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<Settings />));
  return { container, root };
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.removeItem(DATE_PREFERENCE_STORAGE_KEY);
  window.localStorage.removeItem(THEME_PREFERENCE_STORAGE_KEY);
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
    act(() => selector.click());
    expect(JSON.parse(window.localStorage.getItem(DATE_PREFERENCE_STORAGE_KEY))[employeeId].dateFormat).toBe('numeric');
    expect(container.textContent).toContain('เร็ว ๆ นี้');
    expect(container.textContent).toContain('วันที่แบบไทย');
  } finally { act(() => root.unmount()); }
});


test('theme selector exposes labelled choices, current selection, preview, and immediate switching', () => {
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-theme' }));
  const { container, root } = mount();
  try {
    const group = container.querySelector('[role="radiogroup"][aria-label="เลือกธีมสี"]');
    const blue = container.querySelector('input[name="app-theme"][value="mecha-blue"]');
    const violet = container.querySelector('input[name="app-theme"][value="mecha-violet"]');
    expect(group.getAttribute('aria-describedby')).toBe('theme-description');
    expect(blue.checked).toBe(true);
    expect(violet.checked).toBe(false);
    expect(container.textContent).toContain('MECHA Blue');
    expect(container.textContent).toContain('MECHA Violet');
    expect(container.textContent).toContain('เลือกอยู่');

    act(() => violet.click());
    expect(violet.checked).toBe(true);
    expect(blue.checked).toBe(false);
    expect(document.documentElement.dataset.theme).toBe(THEMES.MECHA_VIOLET);
    expect(JSON.parse(window.localStorage.getItem(THEME_PREFERENCE_STORAGE_KEY))['emp-theme'].theme).toBe(THEMES.MECHA_VIOLET);
  } finally { act(() => root.unmount()); }
});
