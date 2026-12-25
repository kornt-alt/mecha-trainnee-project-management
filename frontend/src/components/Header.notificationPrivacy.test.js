// Exercises notification privacy and accessibility through the real frontend providers.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataProvider, useMockData } from '../context/MockDataContext';
import { NotificationCenterProvider, useNotificationCenter } from '../context/NotificationCenterContext';
import { clearLoginSession, continueAsGuest, setLoginSession } from '../utils/session';
import Header from './Header';

jest.mock('react-router-dom', () => ({
  Link: ({ to, state, children, ...props }) => <a href={to} {...props}>{children}</a>,
}));
jest.mock('./common/CalendarDropdown', () => () => null);

let root;
let container;
let workspace;
let system;
let previousActEnvironment;

function Probe() {
  workspace = useMockData();
  system = useNotificationCenter();
  return null;
}

const trigger = () => container.querySelector('#dropdown-notifications');
const badge = () => trigger().querySelector('.notification-badge');
const menuTitles = () => Array.from(container.querySelectorAll('.notification-title'), (title) => title.textContent);
const live = () => container.querySelector('[aria-live="polite"]');
const markAll = () => act(() => container.querySelector('.mark-read-btn').click());

beforeEach(() => {
  previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  setLoginSession('emp-001');
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  act(() => root.render(
    <MockDataProvider>
      <NotificationCenterProvider>
        <Probe />
        <Header />
      </NotificationCenterProvider>
    </MockDataProvider>,
  ));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  clearLoginSession();
  jest.useRealTimers();
  window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
});

test('keeps employee task notices private across logout and switching while preserving read actions', async () => {
  act(() => {
    workspace.addNotification({ employeeId: 'emp-001', title: 'Employee A notice', projectId: 1 });
    workspace.addNotification({ employeeId: 'emp-008', title: 'Employee B notice', projectId: 1 });
  });
  await act(async () => trigger().click());
  expect(menuTitles()).toContain('Employee A notice');
  expect(menuTitles()).not.toContain('Employee B notice');
  expect(Number(badge().textContent)).toBe(system.notifications.filter((item) => item.unread).length + 1);

  const markEmployeeNotificationsRead = workspace.markNotificationsRead;
  act(() => {
    clearLoginSession();
    markEmployeeNotificationsRead('emp-001');
  });
  expect(workspace.actorId).toBe('emp-001');
  expect(menuTitles()).not.toContain('Employee A notice');

  act(continueAsGuest);
  expect(workspace.notifications).toEqual([]);
  expect(menuTitles()).not.toContain('Employee B notice');
  expect(menuTitles()).toContain(system.notifications[0].title);
  expect(Number(badge().textContent)).toBe(system.notifications.filter((item) => item.unread).length);
  markAll();
  expect(system.notifications.every((item) => !item.unread)).toBe(true);

  act(() => setLoginSession('emp-008'));
  expect(workspace.actorId).toBe('emp-001');
  expect(menuTitles()).not.toContain('Employee A notice');
  act(() => workspace.setActorId('emp-008'));
  expect(menuTitles()).toContain('Employee B notice');
  expect(badge().textContent).toBe('1');
  markAll();
  expect(badge()).toBeNull();

  act(() => {
    workspace.setActorId('emp-001');
    setLoginSession('emp-001');
  });
  expect(menuTitles()).toContain('Employee A notice');
  expect(menuTitles()).not.toContain('Employee B notice');
  expect(badge().textContent).toBe('1');
});

test('names the bell consistently and updates its live region only when the unread count changes', async () => {
  expect(trigger().getAttribute('aria-label')).toBe('Notifications');
  expect(badge().getAttribute('aria-hidden')).toBe('true');
  expect(live().getAttribute('aria-atomic')).toBe('true');
  expect(live().textContent).toBe('');

  act(() => system.markNotifications(system.notifications.map((item) => item.id), false));
  expect(badge()).toBeNull();
  expect(trigger().getAttribute('aria-label')).toBe('Notifications');
  expect(live().textContent).toBe('0 unread notifications');

  const changes = [];
  const observer = new MutationObserver((records) => changes.push(...records));
  observer.observe(live(), { childList: true, characterData: true, subtree: true });
  try {
    const initialClock = container.querySelector('.clock-time').textContent;
    for (let tick = 0; tick < 3; tick += 1) {
      await act(async () => jest.advanceTimersByTime(1000));
    }
    expect(container.querySelector('.clock-time').textContent).not.toBe(initialClock);
    expect(changes).toHaveLength(0);

    await act(async () => workspace.addNotification({ employeeId: 'emp-001', title: 'New task notice' }));
    expect(badge().textContent).toBe('1');
    expect(live().textContent).toBe('1 unread notification');
    expect(changes.length).toBeGreaterThan(0);
  } finally {
    observer.disconnect();
  }
});
