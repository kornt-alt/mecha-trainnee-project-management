// Verifies that Header notifications follow their sources independently of the clock.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useMockData } from '../context/MockDataContext';
import { useNotificationCenter } from '../context/NotificationCenterContext';
import { formatThaiDateTime } from '../utils/notificationCenterUtils';
import Header from './Header';

jest.mock('../context/MockDataContext');
jest.mock('../context/NotificationCenterContext');
jest.mock('./common/CalendarDropdown', () => () => null);
jest.mock('react-router-dom', () => ({
  Link: ({ children, to, state, ...props }) => (
    <a href={to} data-task-id={state?.openTaskId} {...props}>{children}</a>
  ),
}));
jest.mock('react-bootstrap', () => {
  const Dropdown = ({ children }) => <div>{children}</div>;
  Dropdown.Toggle = ({ children }) => <button type="button">{children}</button>;
  Dropdown.Menu = (props) => <div {...props} />;
  Dropdown.Item = ({ as: Component, ...props }) => <Component {...props} />;
  return { Dropdown };
});

test('reuses notification results on clock ticks and refreshes when each source changes', () => {
  const previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 3, 9, 0, 0));
  const container = document.createElement('div');
  const root = createRoot(container);
  const readEmployeeId = jest.fn(() => '7');
  const createdAt = '2026-12-03T02:00:00Z';
  const readCreatedAt = jest.fn(() => createdAt);
  const task = { id: 'task', title: 'Assigned task', message: 'Task message', projectId: 1, taskId: 'T1', unread: true };
  Object.defineProperty(task, 'employeeId', { get: readEmployeeId });
  const otherTask = { id: 'other', employeeId: 8, title: 'Other task', time: 'Task time', unread: true };
  const system = { id: 'N-1', title: 'System notice', message: 'System message', unread: true };
  Object.defineProperty(system, 'createdAt', { get: readCreatedAt });
  const additionalSystemNotifications = Array.from({ length: 4 }, (_, index) => ({
    id: `extra-${index}`, title: `System notice ${index + 2}`, createdAt, unread: true,
  }));
  const tasks = { actorId: 7, notifications: [task, otherTask], markNotificationsRead: jest.fn() };
  const systems = { notifications: [system, ...additionalSystemNotifications], markNotifications: jest.fn() };
  useMockData.mockReturnValue(tasks);
  useNotificationCenter.mockReturnValue(systems);

  const render = () => act(() => root.render(<Header />));
  const badge = () => container.querySelector('.notification-badge')?.textContent;
  const items = () => [...container.querySelectorAll('.notification-item')];
  const titles = () => items().map((item) => item.querySelector('.notification-title').textContent);

  try {
    render();
    expect(titles()).toEqual(['Assigned task', 'System notice', 'System notice 2', 'System notice 3', 'System notice 4']);
    expect(badge()).toBe('6');
    expect(items()[0].getAttribute('href')).toBe('/projects/1');
    expect(items()[0].dataset.taskId).toBe('T1');
    expect(items()[0].querySelector('.notification-time').textContent).toBe('—');
    expect(items()[0].querySelector('.notification-desc').textContent).toBe('Task message');
    expect(items()[1].getAttribute('href')).toBe('/notifications/N-1');
    expect(items()[1].querySelector('.notification-time').textContent).toBe(formatThaiDateTime(createdAt));
    expect(readEmployeeId).toHaveBeenCalledTimes(1);
    expect(readCreatedAt).toHaveBeenCalledTimes(1);

    const initialMenu = container.querySelector('.notifications-menu').innerHTML;
    const initialClock = container.querySelector('.clock-time').textContent;
    for (let tick = 0; tick < 3; tick += 1) {
      act(() => jest.advanceTimersByTime(1000));
    }
    expect(container.querySelector('.clock-time').textContent).toBe(initialClock.replace('09:00:00', '09:00:03'));
    expect(container.querySelector('.notifications-menu').innerHTML).toBe(initialMenu);
    expect([readEmployeeId.mock.calls.length, readCreatedAt.mock.calls.length]).toEqual([1, 1]);

    useMockData.mockReturnValue({ ...tasks, actorId: 8 });
    render();
    expect(titles()[0]).toBe('Other task');
    expect(items()[0].getAttribute('href')).toBe('/notifications');
    expect(items()[0].querySelector('.notification-time').textContent).toBe('Task time');

    useMockData.mockReturnValue({ ...tasks, actorId: 8, notifications: [{ ...otherTask, unread: false }] });
    render();
    expect(badge()).toBe('5');
    expect(items()[0].classList.contains('unread')).toBe(false);

    useNotificationCenter.mockReturnValue({ ...systems, notifications: [{ id: 'N-1', createdAt, unread: false, title: 'Updated notice' }] });
    render();
    expect(titles()).toEqual(['Other task', 'Updated notice']);
    expect(badge()).toBeUndefined();
  } finally {
    act(() => root.unmount());
    jest.useRealTimers();
    window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
});
