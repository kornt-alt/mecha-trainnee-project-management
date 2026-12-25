// โหมด api: วันหยุดจาก /company-holidays + ปฏิทิน Minebea · งาน / สิทธิ์จาก MockDataContext (โหมด mock ดู CalendarDropdown.test.js)
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CalendarDropdown from './CalendarDropdown';
import { api, useLoad } from '../../utils/api';
jest.mock('../../utils/api', () => ({ api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), del: jest.fn() }, useLoad: jest.fn() }));
jest.mock('../../utils/dataSource', () => ({ isApiMode: true, DATA_SOURCE: 'api' }));
jest.mock('../../context/MockDataContext', () => ({ useMockData: () => global.__calendarContext }));
jest.mock('react-bootstrap', () => ({ Modal: ({ children }) => <div>{children}</div>, Button: ({ children, ...props }) => <button {...props}>{children}</button> }));
jest.mock('../../utils/datePreferences', () => ({ formatDateDisplay: (value) => value || '—', useEmployeeDateFormat: () => ['thai-abbreviated'] }));
const task = { id: 1, title: 'API task', assigneeId: 'u1', dueDate: '2026-01-01', status: 'in_progress', projectName: 'API project' };
const holiday = { id: 7, title: 'Company day', date: '2026-01-01', description: '' };
let reload;
function setup({ role = 'USER', holidays = [holiday], minebea = [], holidayError = null, tasks = [task] } = {}) { global.__calendarContext = { tasks, actorId: 'u1', access: { isAdmin: role === 'ADMIN' } }; reload = jest.fn(); useLoad.mockImplementation((url) => url?.startsWith('/company-calendar') ? { data: minebea, loading: false, error: null, reload: jest.fn() } : { data: holidays, loading: false, error: holidayError, reload }); const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container); act(() => root.render(<CalendarDropdown isOpen onClose={() => {}} currentTime={new Date(2026, 0, 1, 12)} />)); return { container, unmount: () => { act(() => root.unmount()); container.remove(); } }; }
beforeEach(() => { jest.clearAllMocks(); api.post.mockResolvedValue({}); api.patch.mockResolvedValue({}); api.del.mockResolvedValue({ ok: true }); });
afterEach(() => { window.localStorage.clear(); delete global.__calendarContext; });
test('loads holidays from the API and tasks from the shared context', () => { const view = setup(); expect(useLoad).not.toHaveBeenCalledWith('/tasks'); expect(useLoad).toHaveBeenCalledWith('/company-holidays'); expect(view.container.textContent).toContain('API task'); expect(view.container.textContent).toContain('Company day'); view.unmount(); });
test('renders empty and error retry states', () => { let view = setup({ holidays: [], tasks: [] }); expect(view.container.textContent).toContain('ไม่มีวันหยุดบริษัทในวันนี้'); view.unmount(); view = setup({ holidayError: 'offline' }); expect(view.container.textContent).toContain('ไม่สามารถโหลดวันหยุดบริษัทได้'); act(() => [...view.container.querySelectorAll('button')].find((button) => button.textContent.includes('ลองใหม่')).click()); expect(reload).toHaveBeenCalled(); view.unmount(); });
test('USER is read-only', () => { const view = setup(); expect(view.container.querySelector('.calendar-company-holiday-add')).toBeNull(); expect(view.container.querySelector('[aria-label^="ลบวันหยุด"]')).toBeNull(); view.unmount(); });
test('ADMIN creates through POST', async () => { const view = setup({ role: 'ADMIN' }); act(() => view.container.querySelector('.calendar-company-holiday-add').click()); const form = view.container.querySelector('.calendar-holiday-form'); const inputs = form.querySelectorAll('input'); act(() => { inputs[0].value = '2026-01-01'; inputs[0].dispatchEvent(new Event('change', { bubbles: true })); inputs[1].value = 'New holiday'; inputs[1].dispatchEvent(new Event('change', { bubbles: true })); }); await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); expect(api.post).toHaveBeenCalledWith('/company-holidays', expect.objectContaining({ date: '2026-01-01' })); view.unmount(); });
test('ADMIN updates and deletes through PATCH and DELETE', async () => { const view = setup({ role: 'ADMIN' }); act(() => view.container.querySelector('[aria-label="แก้ไขวันหยุด Company day"]').click()); const form = view.container.querySelector('.calendar-holiday-form'); await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); expect(api.patch).toHaveBeenCalledWith('/company-holidays/7', expect.any(Object)); await act(async () => view.container.querySelector('[aria-label="ลบวันหยุด Company day"]').click()); expect(api.del).toHaveBeenCalledWith('/company-holidays/7'); view.unmount(); });

test('renders each MECHA holiday color in its date cell and agenda row, with green fallback', () => {
  const view = setup({ tasks: [], holidays: [
    { id: 8, title: 'Orange', date: '2026-01-01', color: '#FFA500' },
    { id: 9, title: 'Green', date: '2026-01-01', color: '#00AA55' },
    { id: 10, title: 'Legacy', date: '2026-01-01', color: null },
  ] });
  const rows = [...view.container.querySelectorAll('.calendar-holiday-item-mecha')];
  expect(rows.map((row) => row.style.backgroundColor)).toEqual(['rgb(255, 228, 179)', 'rgb(179, 230, 204)', 'rgb(232, 245, 233)']);
  expect(rows.map((row) => row.style.getPropertyValue('--holiday-color'))).toEqual(['#FFE4B3', '#B3E6CC', '#E8F5E9']);
  const selectDayTwo = (container) => act(() => [...container.querySelectorAll('.calendar-day-btn')].find((button) => button.querySelector('.day-number')?.textContent === '2').click());
  selectDayTwo(view.container);
  const cell = view.container.querySelector('.calendar-day-btn.has-holiday');
  expect(cell.style.backgroundColor).toBe('rgb(255, 228, 179)');
  expect(cell.style.getPropertyValue('--holiday-color')).toBe('#FFE4B3');
  expect([...cell.querySelectorAll('.holiday-indicator-dot')].map((dot) => dot.style.backgroundColor)).toEqual(['rgb(255, 197, 89)', 'rgb(89, 200, 145)', 'rgb(240, 249, 241)']);
  view.unmount();

  const greenView = setup({ tasks: [], holidays: [{ id: 11, title: 'Green only', date: '2026-01-01', color: '#00AA55' }] });
  selectDayTwo(greenView.container);
  expect(greenView.container.querySelector('.calendar-day-btn.has-holiday').style.backgroundColor).toBe('rgb(179, 230, 204)');
  greenView.unmount();

  const legacyView = setup({ tasks: [], holidays: [{ id: 12, title: 'Legacy only', date: '2026-01-01', color: null }] });
  selectDayTwo(legacyView.container);
  expect(legacyView.container.querySelector('.calendar-day-btn.has-holiday').style.backgroundColor).toBe('rgb(232, 245, 233)');
  legacyView.unmount();
});

test('uses holiday text instead of redundant dots when Minebea and MECHA share a date', () => {
  const minebeaEvent = { start: '2026-01-01T01:00:00', title: 'วันขึ้นปีใหม่' };
  const cellFor = (container) => [...container.querySelectorAll('.calendar-day-btn')].find((button) => button.getAttribute('aria-label')?.startsWith('1 มกราคม'));
  let view = setup({ role: 'ADMIN', tasks: [], holidays: [], minebea: [minebeaEvent] });
  expect(cellFor(view.container).querySelector('.minebea-holiday-label').textContent).toBe('ปีใหม่');
  expect(cellFor(view.container).querySelectorAll('.holiday-indicator-dot')).toHaveLength(0);
  view.unmount();

  view = setup({ role: 'ADMIN', tasks: [], holidays: [{ id: 21, title: 'MECHA day', date: '2026-01-01', color: '#FFA500' }] });
  expect(cellFor(view.container).querySelector('.minebea-holiday-label')).toBeNull();
  expect(cellFor(view.container).querySelectorAll('.holiday-indicator-dot')).toHaveLength(1);
  view.unmount();

  view = setup({ role: 'ADMIN', tasks: [], holidays: [{ id: 22, title: 'MECHA New Year', date: '2026-01-01', color: '#FFA500' }], minebea: [minebeaEvent] });
  expect(cellFor(view.container).querySelector('.minebea-holiday-label').textContent).toBe('ปีใหม่');
  expect(cellFor(view.container).querySelectorAll('.holiday-indicator-dot')).toHaveLength(0);
  const rows = [...view.container.querySelectorAll('.calendar-holiday-item')];
  expect(rows.map((row) => row.querySelector('.calendar-holiday-source').textContent)).toEqual(['MECHA', 'Minebea']);
  expect(rows[0].querySelectorAll('.calendar-holiday-actions button')).toHaveLength(2);
  expect(rows[1].querySelectorAll('.calendar-holiday-actions button')).toHaveLength(0);
  view.unmount();
});

test('centers personal activity markers in API holiday label cells only', () => {
  window.localStorage.setItem('mecha.personal-calendar.v1.u1', JSON.stringify([{ id: 'personal-1', date: '2026-01-01', title: 'Personal activity', color: '#7c3aed' }]));
  const view = setup({ tasks: [], holidays: [], minebea: [{ start: '2026-01-01T01:00:00', title: 'วันขึ้นปีใหม่' }] });
  const cell = [...view.container.querySelectorAll('.calendar-day-btn')].find((button) => button.getAttribute('aria-label')?.startsWith('1 มกราคม'));
  expect(cell.querySelector('.calendar-indicators').classList.contains('has-minebea-label')).toBe(true);
  expect(cell.querySelector('.personal-event-indicator-dot')).not.toBeNull();
  expect(cell.querySelector('.holiday-indicator-dot')).toBeNull();
  view.unmount();
});

test('shows the server message when saving a holiday fails and keeps the form open', async () => {
  api.post.mockRejectedValue(new Error('วันหยุดนี้มีอยู่แล้ว'));
  const view = setup({ role: 'ADMIN' });
  act(() => view.container.querySelector('.calendar-company-holiday-add').click());
  const form = view.container.querySelector('.calendar-holiday-form');
  await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(view.container.querySelector('[role="alert"]').textContent).toBe('วันหยุดนี้มีอยู่แล้ว');
  expect(view.container.querySelector('.calendar-holiday-form')).not.toBeNull();
  view.unmount();
});
