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
  const view = mount(true);
  try {
    const day = view.container.querySelector('[title*="Company day"]');
    expect(day).toBeTruthy();
    expect(day.classList.contains('has-holiday')).toBe(true);
    expect(day.classList.contains('is-selected')).toBe(true);
    expect(day.classList.contains('has-tasks')).toBe(true);
    expect(day.classList.contains('has-personal-events')).toBe(true);
    expect(day.querySelectorAll('.holiday-indicator-dot').length).toBeGreaterThan(0); // วันหยุดของ MECHA = จุดสี (ชื่อย่อขึ้นเฉพาะปฏิทิน Minebea)
    expect(day.querySelector('.task-indicator-dot')).not.toBeNull();
    expect(day.querySelector('.personal-event-indicator-dot')).not.toBeNull();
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
  try { expect(viewer.container.querySelector('.calendar-company-holiday-add')).toBeNull(); expect(viewer.container.querySelector('[aria-label="แก้ไขวันหยุด Company day"]')).toBeNull(); }
  finally { viewer.unmount(); }
  const admin = mount(true);
  try { expect(admin.container.querySelector('.calendar-company-holiday-add')).not.toBeNull(); expect(admin.container.querySelector('[aria-label="แก้ไขวันหยุด Company day"]')).not.toBeNull(); expect(admin.container.querySelector('[aria-label="ลบวันหยุด Company day"]')).not.toBeNull(); }
  finally { admin.unmount(); }
});

test('Admin can create, edit, and delete holidays from the selected date', async () => {
  const admin = mount(true);
  try {
    act(() => admin.container.querySelector('.calendar-company-holiday-add').click());
    const nameInput = admin.container.querySelector('[aria-label="ชื่อวันหยุด"]');
    act(() => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(nameInput, 'New holiday'); nameInput.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => admin.container.querySelector('.calendar-holiday-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(JSON.parse(window.localStorage.getItem(COMPANY_HOLIDAYS_KEY))).toHaveLength(3);
    const edit = admin.container.querySelector('[aria-label="แก้ไขวันหยุด New holiday"]');
    expect(edit).not.toBeNull();
    act(() => edit.click());
    const editName = admin.container.querySelector('[aria-label="ชื่อวันหยุด"]');
    act(() => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(editName, 'Renamed holiday'); editName.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => admin.container.querySelector('.calendar-holiday-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(JSON.parse(window.localStorage.getItem(COMPANY_HOLIDAYS_KEY)).find(({ name }) => name === 'Renamed holiday')).toBeTruthy();
    await act(async () => admin.container.querySelector('[aria-label="ลบวันหยุด Renamed holiday"]').click());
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

test('Admin saves a complete preset without creating or closing the holiday form and selects recent color', async () => {
  const view = mount(true);
  try {
    act(() => view.container.querySelector('.calendar-company-holiday-add').click());
    const setInput = (label, value) => { const input = view.container.querySelector(`[aria-label="${label}"]`); Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value); act(() => input.dispatchEvent(new Event('input', { bubbles: true }))); };
    setInput('ชื่อวันหยุด', 'Songkran Festival');
    setInput('รายละเอียดวันหยุด', 'Annual company holiday');
    setInput('สีวันหยุด', '#ee7766');
    act(() => view.container.querySelector('.calendar-preset-save-link').click());
    setInput('ชื่อ Preset', 'Songkran');
    act(() => view.container.querySelector('.holiday-preset-name-entry button').click());
    const presets = JSON.parse(localStorage.getItem('mecha.company-holiday-presets.v1'));
    expect(presets).toHaveLength(1);
    expect(presets[0]).toMatchObject({ name: 'Songkran', title: 'Songkran Festival', color: '#ee7766', description: 'Annual company holiday' });
    expect(presets[0]).not.toHaveProperty('date');
    expect(view.container.querySelector('.calendar-holiday-form')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(COMPANY_HOLIDAYS_KEY))).toHaveLength(2);
    await act(async () => view.container.querySelector('.calendar-holiday-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(JSON.parse(localStorage.getItem(COMPANY_HOLIDAYS_KEY))).toHaveLength(3);
    expect(JSON.parse(localStorage.getItem('mecha.company-holiday-recent-colors.v1'))).toContain('#ee7766');
    act(() => view.container.querySelector('.calendar-company-holiday-add').click());
    const recent = view.container.querySelector('[aria-label="เลือกสี #ee7766"]');
    expect(recent).not.toBeNull();
    expect(recent.classList.contains('holiday-recent-color')).toBe(true);
    act(() => recent.click());
    expect(view.container.querySelector('[aria-label="สีวันหยุด"]').value).toBe('#ee7766');
  } finally { view.unmount(); }
});

test('non-admin users can save private personal presets but do not receive holiday management controls', () => {
  const view = mount(false);
  try { act(() => view.container.querySelector('.calendar-personal-events .calendar-holiday-add').click()); expect(view.container.querySelector('.calendar-preset-save-link')).not.toBeNull(); expect(view.container.querySelector('.calendar-company-holiday-add')).toBeNull(); }
  finally { view.unmount(); }
});

test('holiday template dropdown shows names and applies fields without changing date', () => {
  localStorage.setItem('mecha.company-holiday-presets.v1', JSON.stringify([{ id: 'songkran', name: 'Songkran', title: 'Songkran Festival', color: '#ee7766', description: 'Annual holiday' }]));
  const view = mount(true);
  try {
    act(() => view.container.querySelector('.calendar-company-holiday-add').click());
    const date = view.container.querySelector('[aria-label="วันที่วันหยุด"]').value;
    const select = view.container.querySelector('[aria-label="Holiday Template"]');
    expect(select.textContent).toContain('Songkran');
    act(() => { select.value = 'songkran'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(view.container.querySelector('[aria-label="ชื่อวันหยุด"]').value).toBe('Songkran Festival');
    expect(view.container.querySelector('[aria-label="รายละเอียดวันหยุด"]').value).toBe('Annual holiday');
    expect(view.container.querySelector('[aria-label="สีวันหยุด"]').value).toBe('#ee7766');
    expect(view.container.querySelector('[aria-label="วันที่วันหยุด"]').value).toBe(date);
  } finally { view.unmount(); }
});

test('filters a used template by date while allowing it for its own edit form', () => {
  localStorage.setItem('mecha.company-holiday-presets.v1', JSON.stringify([{ id: 'p', name: 'Songkran', title: 'Songkran Festival', color: '#ee7766', description: '' }]));
  localStorage.setItem(COMPANY_HOLIDAYS_KEY, JSON.stringify([{ id: 'h', date: '2026-01-01', name: 'Songkran Festival', color: '#ee7766' }]));
  const view = mount(true);
  try {
    act(() => view.container.querySelector('.calendar-company-holiday-add').click());
    expect(view.container.querySelector('[aria-label="Holiday Template"] option[value="p"]')).toBeNull();
    const date = view.container.querySelector('[aria-label="วันที่วันหยุด"]');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(date, '2026-01-02');
    act(() => date.dispatchEvent(new Event('change', { bubbles: true })));
    expect(view.container.querySelector('[aria-label="Holiday Template"] option[value="p"]')).not.toBeNull();
  } finally { view.unmount(); }
});

test('personal indicator dots use each stored color and update after editing', () => {
  localStorage.setItem('mecha.personal-calendar.v1.u1', JSON.stringify([
    { id: 'color-a', date: '2026-01-01', title: 'Color A', color: '#123456' },
    { id: 'color-b', date: '2026-01-01', title: 'Color B', color: '#abcdef' },
  ]));
  const view = mount(false, 'u1');
  try {
    const day = view.container.querySelector('.calendar-day-btn[title^="1 มกราคม"]');
    expect([...day.querySelectorAll('.personal-event-indicator-dot')].map((dot) => dot.style.backgroundColor)).toEqual(['rgb(18, 52, 86)', 'rgb(171, 205, 239)']);
    act(() => view.container.querySelector('[aria-label="แก้ไขกิจกรรม Color A"]').click());
    const color = view.container.querySelector('[aria-label="สีกิจกรรม"]');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(color, '#ff5500');
    act(() => color.dispatchEvent(new Event('input', { bubbles: true })));
    act(() => color.dispatchEvent(new Event('change', { bubbles: true })));
    act(() => view.container.querySelector('.calendar-personal-event-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const updated = view.container.querySelector('.calendar-day-btn[title^="1 มกราคม"]');
    expect([...updated.querySelectorAll('.personal-event-indicator-dot')].map((dot) => dot.style.backgroundColor)).toEqual(['rgb(255, 85, 0)', 'rgb(171, 205, 239)']);
    expect(JSON.parse(localStorage.getItem('mecha.personal-calendar.v1.u1')).find(({ id }) => id === 'color-a').color).toBe('#ff5500');
  } finally { view.unmount(); }
});

test('personal event cards use their event color tint and update after color edit', () => {
  localStorage.setItem('mecha.personal-calendar.v1.u1', JSON.stringify([
    { id: 'card-a', date: '2026-01-01', title: 'Card A', color: '#123456' },
    { id: 'card-b', date: '2026-01-01', title: 'Card B', color: '#abcdef' },
  ]));
  const view = mount(false, 'u1');
  try {
    const cardA = view.container.querySelector('[aria-label="กิจกรรมส่วนตัว"] .calendar-personal-event-item');
    const cardB = cardA.nextElementSibling;
    expect(cardA.style.getPropertyValue('--personal-event-color')).toBe('#123456');
    expect(cardA.style.getPropertyValue('--personal-event-tint')).toContain('#123456');
    expect(cardB.style.getPropertyValue('--personal-event-color')).toBe('#abcdef');
    expect(cardB.style.getPropertyValue('--personal-event-tint')).toContain('#abcdef');
    act(() => view.container.querySelector('[aria-label="แก้ไขกิจกรรม Card A"]').click());
    const input = view.container.querySelector('[aria-label="สีกิจกรรม"]');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, '#ff5500');
    act(() => input.dispatchEvent(new Event('input', { bubbles: true })));
    act(() => input.dispatchEvent(new Event('change', { bubbles: true })));
    act(() => view.container.querySelector('.calendar-personal-event-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(view.container.querySelector('[aria-label="กิจกรรมส่วนตัว"] .calendar-personal-event-item').style.getPropertyValue('--personal-event-tint')).toContain('#ff5500');
  } finally { view.unmount(); }
});

test('personal presets save without creating events, apply without changing date, and persist per user', () => {
  const view = mount(false, 'u1');
  try {
    act(() => view.container.querySelector('.calendar-personal-events .calendar-holiday-add').click());
    const setInput = (label, value) => {
      const input = view.container.querySelector(`[aria-label="${label}"]`);
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
      act(() => { input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); });
    };
    const dateBefore = view.container.querySelector('[aria-label="วันที่กิจกรรม"]').value;
    setInput('ชื่อกิจกรรม', 'Dental visit');
    setInput('รายละเอียดกิจกรรม', 'Annual checkup');
    setInput('สีกิจกรรม', '#aa0055');
    act(() => view.container.querySelector('.calendar-preset-save-link').click());
    setInput('ชื่อ Preset กิจกรรม', 'Clinic');
    act(() => view.container.querySelector('.holiday-preset-name-entry button').click());
    const presets = JSON.parse(localStorage.getItem('mecha.personal-calendar-presets.v1.u1'));
    expect(presets).toHaveLength(1);
    expect(presets[0]).toMatchObject({ name: 'Clinic', title: 'Dental visit', color: '#aa0055', description: 'Annual checkup' });
    expect(presets[0]).not.toHaveProperty('date');
    expect(view.container.querySelector('[aria-label="วันที่กิจกรรม"]').value).toBe(dateBefore);
    expect(view.container.querySelector('.calendar-personal-event-form')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem('mecha.personal-calendar.v1.u1'))).toHaveLength(1);

    const select = view.container.querySelector('[aria-label="Event Preset"]');
    expect(select.textContent).toContain('Clinic');
    act(() => { select.value = presets[0].id; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(view.container.querySelector('[aria-label="ชื่อกิจกรรม"]').value).toBe('Dental visit');
    expect(view.container.querySelector('[aria-label="รายละเอียดกิจกรรม"]').value).toBe('Annual checkup');
    expect(view.container.querySelector('[aria-label="สีกิจกรรม"]').value).toBe('#aa0055');
    expect(view.container.querySelector('[aria-label="วันที่กิจกรรม"]').value).toBe(dateBefore);
    expect(JSON.parse(localStorage.getItem('mecha.personal-calendar-presets.v1.u2') || '[]')).toEqual([]);
  } finally { view.unmount(); }
});

test('personal preset edit/delete and recent-color swatches are user scoped', () => {
  localStorage.setItem('mecha.personal-calendar-presets.v1.u1', JSON.stringify([{ id: 'p1', name: 'Old', title: 'Old title', color: '#123456', description: 'Old details' }]));
  localStorage.setItem('mecha.personal-calendar-recent-colors.v1.u1', JSON.stringify(['#123456', '#abcdef']));
  const view = mount(false, 'u1');
  try {
    act(() => view.container.querySelector('.calendar-personal-events .calendar-holiday-add').click());
    const select = view.container.querySelector('[aria-label="Event Preset"]');
    act(() => { select.value = 'p1'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(view.container.querySelector('[aria-label="แก้ไข Preset ส่วนตัว"]').disabled).toBe(false);
    act(() => view.container.querySelector('[aria-label="แก้ไข Preset ส่วนตัว"]').click());
    const title = view.container.querySelector('[aria-label="ชื่อแม่แบบกิจกรรม"]');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(title, 'Updated title');
    act(() => { title.dispatchEvent(new Event('input', { bubbles: true })); title.dispatchEvent(new Event('change', { bubbles: true })); });
    act(() => view.container.querySelector('.holiday-preset-name-entry button').click());
    expect(JSON.parse(localStorage.getItem('mecha.personal-calendar-presets.v1.u1'))[0].title).toBe('Updated title');
    const swatch = view.container.querySelector('[aria-label="เลือกสีส่วนตัว #abcdef"]');
    expect(swatch.classList.contains('holiday-recent-color')).toBe(true);
    act(() => swatch.click());
    expect(view.container.querySelector('[aria-label="สีกิจกรรม"]').value).toBe('#abcdef');
    act(() => { select.value = 'p1'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    act(() => view.container.querySelector('[aria-label="ลบ Preset ส่วนตัว"]').click());
    expect(window.confirm).toHaveBeenCalled();
    window.confirm.mockRestore();
    expect(JSON.parse(localStorage.getItem('mecha.personal-calendar-presets.v1.u1'))).toEqual([]);
    expect(JSON.parse(localStorage.getItem('mecha.personal-calendar.v1.u1'))).toHaveLength(1);
  } finally { view.unmount(); }
});

test('saving a personal event records unique recent colors and another user has separate preferences', () => {
  const view = mount(false, 'u1');
  try {
    act(() => view.container.querySelector('.calendar-personal-events .calendar-holiday-add').click());
    const title = view.container.querySelector('[aria-label="ชื่อกิจกรรม"]');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(title, 'Color event');
    act(() => { title.dispatchEvent(new Event('input', { bubbles: true })); title.dispatchEvent(new Event('change', { bubbles: true })); });
    const color = view.container.querySelector('[aria-label="สีกิจกรรม"]');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(color, '#aa0055');
    act(() => { color.dispatchEvent(new Event('input', { bubbles: true })); color.dispatchEvent(new Event('change', { bubbles: true })); });
    act(() => view.container.querySelector('.calendar-personal-event-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(JSON.parse(localStorage.getItem('mecha.personal-calendar-recent-colors.v1.u1'))).toEqual(['#aa0055']);
    act(() => view.container.querySelector('.calendar-personal-events .calendar-holiday-add').click());
    expect(view.container.querySelector('[aria-label="เลือกสีส่วนตัว #aa0055"]').classList.contains('holiday-recent-color')).toBe(true);
  } finally { view.unmount(); }
  const other = mount(false, 'u2');
  try { act(() => other.container.querySelector('.calendar-personal-events .calendar-holiday-add').click()); expect(other.container.querySelector('[aria-label="Event Preset"]').textContent).toContain('ยังไม่มี Preset'); expect(other.container.querySelectorAll('.holiday-recent-color')).toHaveLength(0); }
  finally { other.unmount(); }
});
