// Verifies calendar expansion, holiday visibility, and administrator-only controls.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CalendarDropdown from './CalendarDropdown';
import { MockDataContext } from '../../context/MockDataContext';
import { COMPANY_HOLIDAYS_KEY } from '../../utils/companyHolidays';

jest.mock('../../utils/datePreferences', () => ({ formatDateDisplay: (value) => value || '—', useEmployeeDateFormat: () => ['thai-abbreviated'] }));
jest.mock('react-bootstrap', () => ({ Modal: ({ children }) => <div>{children}</div>, Button: ({ children, ...props }) => <button {...props}>{children}</button> }));

function mount(isAdmin = false) {
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<MockDataContext.Provider value={{ tasks: [{ id: 'task-1', title: 'Task', dueDate: '2026-01-01', status: 'in_progress' }], access: { isAdmin } }}><CalendarDropdown isOpen onClose={() => {}} currentTime={new Date(2026, 0, 1, 12)} /></MockDataContext.Provider>));
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

beforeEach(() => { window.localStorage.setItem(COMPANY_HOLIDAYS_KEY, JSON.stringify([{ id: 'h1', date: '2026-01-01', name: 'Company day', description: '' }, { id: 'h2', date: '2026-01-01', name: 'Second day', description: '' }])); });
afterEach(() => window.localStorage.clear());

test('expands the existing calendar in place and retains date tasks and holiday details', () => {
  const view = mount(false);
  try {
    const day = view.container.querySelector('[title*="Company day"]');
    expect(day).toBeTruthy();
    expect(day.querySelectorAll('.holiday-indicator-dot')).toHaveLength(1);
    expect(day.querySelectorAll('.task-indicator-dot')).toHaveLength(1);
    expect(view.container.textContent).toContain('Task');
    expect(view.container.textContent).toContain('Company day');
    expect(view.container.textContent).toContain('Second day');
    act(() => view.container.querySelector('.calendar-expand-btn').click());
    expect(view.container.querySelector('.calendar-dropdown-menu').classList.contains('calendar-expanded')).toBe(true);
    expect(view.container.querySelector('[aria-label="เดือนก่อนหน้า"]')).toBeTruthy();
    expect(view.container.textContent).toContain('Task');
  } finally { view.unmount(); }
});

test('only Admin sees holiday create/edit/delete controls', () => {
  const viewer = mount(false);
  try { expect(viewer.container.querySelector('.calendar-holiday-add')).toBeNull(); expect(viewer.container.querySelector('[aria-label="แก้ไข Company day"]')).toBeNull(); }
  finally { viewer.unmount(); }
  const admin = mount(true);
  try { expect(admin.container.querySelector('.calendar-holiday-add')).not.toBeNull(); expect(admin.container.querySelector('[aria-label="แก้ไข Company day"]')).not.toBeNull(); expect(admin.container.querySelector('[aria-label="ลบ Company day"]')).not.toBeNull(); }
  finally { admin.unmount(); }
});

test('Admin can create, edit, and delete holidays from the selected date', () => {
  const admin = mount(true);
  try {
    act(() => admin.container.querySelector('.calendar-holiday-add').click());
    const nameInput = admin.container.querySelector('[aria-label="ชื่อวันหยุด"]');
    act(() => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(nameInput, 'New holiday'); nameInput.dispatchEvent(new Event('change', { bubbles: true })); });
    act(() => admin.container.querySelector('.calendar-holiday-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(JSON.parse(window.localStorage.getItem(COMPANY_HOLIDAYS_KEY))).toHaveLength(3);
    const edit = admin.container.querySelector('[aria-label="แก้ไข New holiday"]');
    expect(edit).not.toBeNull();
    act(() => edit.click());
    const editName = admin.container.querySelector('[aria-label="ชื่อวันหยุด"]');
    act(() => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(editName, 'Renamed holiday'); editName.dispatchEvent(new Event('change', { bubbles: true })); });
    act(() => admin.container.querySelector('.calendar-holiday-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(JSON.parse(window.localStorage.getItem(COMPANY_HOLIDAYS_KEY)).find(({ name }) => name === 'Renamed holiday')).toBeTruthy();
    act(() => admin.container.querySelector('[aria-label="ลบ Renamed holiday"]').click());
    expect(JSON.parse(window.localStorage.getItem(COMPANY_HOLIDAYS_KEY))).toHaveLength(2);
  } finally { admin.unmount(); }
});
