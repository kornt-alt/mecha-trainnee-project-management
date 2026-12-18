// Verifies calendar expansion, holiday visibility, and administrator-only controls.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CalendarDropdown from './CalendarDropdown';
import { MockDataContext } from '../../context/MockDataContext';
import { COMPANY_HOLIDAYS_KEY } from '../../utils/companyHolidays';

jest.mock('../../utils/datePreferences', () => ({ formatDateDisplay: (value) => value || '—', useEmployeeDateFormat: () => ['thai-abbreviated'] }));
jest.mock('react-bootstrap', () => ({ Modal: ({ children }) => <div>{children}</div>, Button: ({ children, ...props }) => <button {...props}>{children}</button> }));

function mount(isAdmin = false, actorId = 'u1') {
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<MockDataContext.Provider value={{ tasks: [{ id: 'task-1', title: 'Assigned', assigneeId: 'u1', dueDate: '2026-01-01', status: 'in_progress' }, { id: 'task-2', title: 'Other employee', assigneeId: 'u2', dueDate: '2026-01-01', status: 'in_progress' }], access: { isAdmin }, actorId }}><CalendarDropdown isOpen onClose={() => {}} currentTime={new Date(2026, 0, 1, 12)} /></MockDataContext.Provider>));
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

beforeEach(() => { window.localStorage.setItem('mecha.personal-calendar.v1.u1', JSON.stringify([{ id: 'p1', date: '2026-01-01', title: 'Personal item', description: '', color: '#123456' }])); window.localStorage.setItem(COMPANY_HOLIDAYS_KEY, JSON.stringify([{ id: 'h1', date: '2026-01-01', name: 'Company day', description: '' }, { id: 'h2', date: '2026-01-01', name: 'Second day', description: '' }])); });
afterEach(() => window.localStorage.clear());

test('expands the existing calendar in place and retains date tasks and holiday details', () => {
  const view = mount(false);
  try {
    const day = view.container.querySelector('[title*="Company day"]');
    expect(day).toBeTruthy();
    expect(day.querySelectorAll('.holiday-indicator-dot')).toHaveLength(1);
    expect(day.querySelectorAll('.task-indicator-dot')).toHaveLength(1);
    expect(view.container.textContent).toContain('Assigned');
    expect(view.container.textContent).not.toContain('Other employee');
    expect(view.container.textContent).toContain('Personal item');
    expect(view.container.textContent).toContain('Company day');
    expect(view.container.textContent).toContain('Second day');
    act(() => view.container.querySelector('.calendar-expand-btn').click());
    expect(view.container.querySelector('.calendar-dropdown-menu').classList.contains('calendar-expanded')).toBe(true);
    expect(view.container.querySelector('[aria-label="เดือนก่อนหน้า"]')).toBeTruthy();
    expect(view.container.textContent).toContain('Assigned');
  } finally { view.unmount(); }
});

test('only Admin sees holiday create/edit/delete controls', () => {
  const viewer = mount(false);
  try { expect(viewer.container.querySelector('.calendar-company-holiday-add')).toBeNull(); expect(viewer.container.querySelector('[aria-label="แก้ไข Company day"]')).toBeNull(); }
  finally { viewer.unmount(); }
  const admin = mount(true);
  try { expect(admin.container.querySelector('.calendar-company-holiday-add')).not.toBeNull(); expect(admin.container.querySelector('[aria-label="แก้ไข Company day"]')).not.toBeNull(); expect(admin.container.querySelector('[aria-label="ลบ Company day"]')).not.toBeNull(); }
  finally { admin.unmount(); }
});

test('Admin can create, edit, and delete holidays from the selected date', () => {
  const admin = mount(true);
  try {
    act(() => admin.container.querySelector('.calendar-company-holiday-add').click());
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


test('personal events are editable only in the current user storage and task assignment is filtered', () => {
  const view = mount(false, 'u1');
  try {
    expect(view.container.textContent).toContain('Personal item');
    expect(view.container.textContent).toContain('Assigned');
    expect(view.container.textContent).not.toContain('Other employee');
    act(() => view.container.querySelector('[aria-label="แก้ไขกิจกรรม Personal item"]').click());
    expect(view.container.querySelector('[aria-label="สีกิจกรรม"]').value).toBe('#123456');
    expect(JSON.parse(localStorage.getItem('mecha.personal-calendar.v1.u2') || '[]')).toEqual([]);
  } finally { view.unmount(); }
  const other = mount(false, 'u2');
  try { expect(other.container.textContent).not.toContain('Personal item'); } finally { other.unmount(); }
});

test('user can create, edit, change color, persist, and delete personal events', () => {
  const view = mount(false, 'u1');
  const setInput = (input, value) => {
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(input.type === 'color' ? window.HTMLInputElement.prototype : window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const submit = () => act(() => view.container.querySelector('.calendar-personal-event-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  try {
    act(() => view.container.querySelector('.calendar-personal-events .calendar-holiday-add').click());
    setInput(view.container.querySelector('[aria-label="ชื่อกิจกรรม"]'), 'Doctor');
    setInput(view.container.querySelector('[aria-label="รายละเอียดกิจกรรม"]'), 'Checkup');
    setInput(view.container.querySelector('[aria-label="สีกิจกรรม"]'), '#00aa55');
    submit();
    let saved = JSON.parse(localStorage.getItem('mecha.personal-calendar.v1.u1'));
    expect(saved).toHaveLength(2);
    expect(saved.find(({ title }) => title === 'Doctor')).toMatchObject({ date: '2026-01-01', description: 'Checkup', color: '#00aa55' });
    expect(view.container.textContent).toContain('Doctor');

    act(() => view.container.querySelector('[aria-label="แก้ไขกิจกรรม Doctor"]').click());
    setInput(view.container.querySelector('[aria-label="ชื่อกิจกรรม"]'), 'Appointment');
    setInput(view.container.querySelector('[aria-label="สีกิจกรรม"]'), '#aa0055');
    submit();
    saved = JSON.parse(localStorage.getItem('mecha.personal-calendar.v1.u1'));
    expect(saved.find(({ title }) => title === 'Appointment')).toMatchObject({ color: '#aa0055', description: 'Checkup' });
    expect(saved.some(({ title }) => title === 'Doctor')).toBe(false);

    act(() => view.container.querySelector('[aria-label="ลบกิจกรรม Appointment"]').click());
    expect(JSON.parse(localStorage.getItem('mecha.personal-calendar.v1.u1'))).toHaveLength(1);
    expect(view.container.textContent).not.toContain('Appointment');
  } finally { view.unmount(); }
});
