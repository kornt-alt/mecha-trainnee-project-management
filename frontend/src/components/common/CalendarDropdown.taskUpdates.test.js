// Calendar consumes authenticated task snapshots from the tasks API.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CalendarDropdown from './CalendarDropdown';
import { useLoad } from '../../utils/api';

jest.mock('../../utils/api', () => ({ api: { put: jest.fn(), post: jest.fn(), del: jest.fn() }, useLoad: jest.fn() }));
const tasks = [
  { id: 1, projectId: 7, title: 'Calendar live task', assigneeId: 'emp-009', status: 'in_progress', dueDate: '2026-12-22' },
  { id: 2, projectId: 7, title: 'Calendar second task', assigneeId: 'emp-009', status: 'in_progress', dueDate: '2026-12-22' },
  { id: 3, projectId: 7, title: 'Other user task', assigneeId: 'emp-002', status: 'in_progress', dueDate: '2026-12-22' },
];
let root, container;
beforeEach(() => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-009', token: 'test', user: { userid: 'emp-009', role: 'USER' } }));
  useLoad.mockImplementation((url) => ({ data: url === '/tasks' ? tasks : [], loading: false, error: null, reload: jest.fn() }));
  container = document.body.appendChild(document.createElement('div')); root = createRoot(container);
  act(() => root.render(<CalendarDropdown isOpen onClose={() => {}} currentTime={new Date(2026, 11, 18, 12)} />));
});
afterEach(() => { act(() => root.unmount()); container.remove(); window.sessionStorage.clear(); jest.clearAllMocks(); });
const day = (number) => container.querySelector(`.calendar-day-btn[title^="${number} ธันวาคม 2569"]`);
const selectDay = (number) => act(() => day(number).click());
const rows = (name) => [...container.querySelectorAll('.calendar-task-item')].filter((item) => item.textContent.includes(name));
test('loads assigned tasks from the authenticated API and shows task marker and row', () => {
  expect(useLoad).toHaveBeenCalledWith('/tasks');
  expect(day(22).classList.contains('has-tasks')).toBe(true);
  selectDay(22);
  expect(rows('Calendar live task')).toHaveLength(1);
});
test('loads task snapshots without rendering another employee task', () => {
  selectDay(22);
  expect(rows('Calendar live task')).toHaveLength(1);
  expect(rows('Other user task')).toHaveLength(0);
});
test('renders each task due on one date exactly once', () => {
  selectDay(22);
  expect(rows('Calendar live task')).toHaveLength(1);
  expect(rows('Calendar second task')).toHaveLength(1);
  expect(container.querySelectorAll('.calendar-task-item')).toHaveLength(2);
});
test('dates without tasks have no task marker', () => {
  expect(day(23).classList.contains('has-tasks')).toBe(false);
});
test('does not issue task mutations from the read-only calendar task list', () => {
  const { api } = require('../../utils/api');
  expect(api.put).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled(); expect(api.del).not.toHaveBeenCalled();
});
