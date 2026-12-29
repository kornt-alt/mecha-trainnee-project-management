// Verifies live Calendar task updates through the real in-memory task provider.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CalendarDropdown from './CalendarDropdown';
import { MockDataProvider, useMockData } from '../../context/MockDataContext';

let workspace;
let liveTaskId;
function TaskControls() {
  workspace = useMockData();
  const makeTask = (title, dueDate, assigneeId = 'emp-009') => {
    const task = workspace.createTask({ projectId: 1, title, assigneeId, reviewerId: assigneeId, dueDate, status: 'not_started' });
    if (title === 'Calendar live task') liveTaskId = task?.id;
    return task;
  };
  return <div>
    <button type="button" data-testid="create-one" onClick={() => makeTask('Calendar live task', '2026-12-22')}>create</button>
    <button type="button" data-testid="create-second" onClick={() => makeTask('Calendar second task', '2026-12-22')}>create second</button>
    <button type="button" data-testid="move-task" onClick={() => workspace.updateTask(liveTaskId, { dueDate: '2026-12-24' }, { type: 'task_updated' })}>move</button>
    <button type="button" data-testid="reassign-task" onClick={() => workspace.updateTask(liveTaskId, { assigneeId: 'emp-002' }, { type: 'task_updated', reason: 'verification' })}>reassign</button>
    <button type="button" data-testid="delete-task" onClick={() => workspace.deleteTask(liveTaskId)}>delete</button>
    <button type="button" data-testid="switch-user" onClick={() => workspace.setActorId('emp-002')}>switch</button>
  </div>;
}

function mountCalendar() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<MockDataProvider><TaskControls /><CalendarDropdown isOpen onClose={() => {}} currentTime={new Date(2026, 11, 18, 12)} /></MockDataProvider>));
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}
const click = (container, selector) => act(() => container.querySelector(selector).click());
const day = (container, number) => container.querySelector(`.calendar-day-btn[title^="${number} ธันวาคม 2569"]`);
const selectDay = (container, number) => click(container, `.calendar-day-btn[title^="${number} ธันวาคม 2569"]`);
const taskRows = (container, title) => [...container.querySelectorAll('.calendar-task-item')].filter((row) => row.textContent.includes(title));

beforeEach(() => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  liveTaskId = null;
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-009' }));
});
afterEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

test('newly created assigned task immediately marks its due date and appears when selected', () => {
  const view = mountCalendar();
  try {
    click(view.container, '[data-testid="create-one"]');
    const created = workspace.tasks.find((task) => task.title === 'Calendar live task');
    expect(created).toBeTruthy();
    expect(day(view.container, 22).classList.contains('has-tasks')).toBe(true);
    selectDay(view.container, 22);
    expect(taskRows(view.container, 'Calendar live task')).toHaveLength(1);
  } finally { view.unmount(); }
});

test('changing a due date removes the old date entry and marks the new date', () => {
  const view = mountCalendar();
  try {
    click(view.container, '[data-testid="create-one"]');
    click(view.container, '[data-testid="move-task"]');
    selectDay(view.container, 22);
    expect(taskRows(view.container, 'Calendar live task')).toHaveLength(0);
    expect(day(view.container, 22).classList.contains('has-tasks')).toBe(false);
    expect(day(view.container, 24).classList.contains('has-tasks')).toBe(true);
    selectDay(view.container, 24);
    expect(taskRows(view.container, 'Calendar live task')).toHaveLength(1);
  } finally { view.unmount(); }
});

test('reassignment moves the task between current-user calendars subject to shared project visibility', () => {
  const view = mountCalendar();
  try {
    click(view.container, '[data-testid="create-one"]');
    selectDay(view.container, 22);
    expect(taskRows(view.container, 'Calendar live task')).toHaveLength(1);
    click(view.container, '[data-testid="reassign-task"]');
    expect(taskRows(view.container, 'Calendar live task')).toHaveLength(0);
    expect(day(view.container, 22).classList.contains('has-tasks')).toBe(false);
    click(view.container, '[data-testid="switch-user"]');
    expect(day(view.container, 22).classList.contains('has-tasks')).toBe(true);
    selectDay(view.container, 22);
    expect(taskRows(view.container, 'Calendar live task')).toHaveLength(1);
  } finally { view.unmount(); }
});

test('deleting a task removes its selected-date row and marker', () => {
  const view = mountCalendar();
  try {
    click(view.container, '[data-testid="create-one"]');
    selectDay(view.container, 22);
    expect(taskRows(view.container, 'Calendar live task')).toHaveLength(1);
    click(view.container, '[data-testid="delete-task"]');
    expect(taskRows(view.container, 'Calendar live task')).toHaveLength(0);
    expect(day(view.container, 22).classList.contains('has-tasks')).toBe(false);
  } finally { view.unmount(); }
});

test('multiple tasks due on one date each render exactly once', () => {
  const view = mountCalendar();
  try {
    click(view.container, '[data-testid="create-one"]');
    click(view.container, '[data-testid="create-second"]');
    selectDay(view.container, 22);
    expect(taskRows(view.container, 'Calendar live task')).toHaveLength(1);
    expect(taskRows(view.container, 'Calendar second task')).toHaveLength(1);
    expect(view.container.querySelectorAll('.calendar-task-item')).toHaveLength(2);
  } finally { view.unmount(); }
});
