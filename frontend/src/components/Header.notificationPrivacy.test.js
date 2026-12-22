// Exercises notification privacy and accessibility through the real frontend providers.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataProvider, useMockData } from '../context/MockDataContext';
import { NotificationCenterProvider, useNotificationCenter } from '../context/NotificationCenterContext';
import { clearLoginSession, continueAsGuest, setLoginSession } from '../utils/session';
import Header from './Header';
import { api } from '../utils/api';

jest.mock('../utils/api', () => ({ api: { get: jest.fn().mockResolvedValue([]) } }));

jest.mock('react-router-dom', () => ({
  Link: ({ to, state, children, ...props }) => <a href={to} {...props}>{children}</a>,
}));
jest.mock('./common/CalendarDropdown', () => () => null);

const sessionFor = (employeeId) => ({ token: `x.${window.btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.x`, user: { userid: employeeId, employeeId, role: 'USER' } });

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

beforeEach(() => {
  api.get.mockResolvedValue([]);
  previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  setLoginSession(sessionFor('emp-001'));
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

test('authenticated Header never displays mock task notices across identity changes', async () => {
  act(() => {
    workspace.addNotification({ employeeId: 'emp-001', title: 'Employee A notice', projectId: 1 });
    workspace.addNotification({ employeeId: 'emp-008', title: 'Employee B notice', projectId: 1 });
  });
  await act(async () => trigger().click());
  expect(menuTitles()).not.toContain('Employee A notice');
  expect(menuTitles()).not.toContain('Employee B notice');
  expect(badge()).toBeNull();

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
  expect(system.notifications).toEqual([]);
  expect(system.markNotifications(['NTF-24018'], false).status).toBe('forbidden');
  expect(badge()).toBeNull();

  act(() => setLoginSession(sessionFor('emp-008')));
  expect(workspace.actorId).toBe('emp-001');
  expect(menuTitles()).not.toContain('Employee A notice');
  expect(menuTitles()).not.toContain('Employee B notice');
  expect(system.notifications).toEqual([]);
  act(() => workspace.setActorId('emp-008'));
  expect(menuTitles()).not.toContain('Employee B notice');
  expect(container.querySelector('.mark-read-btn')).toBeNull();
  const employeeBNotice = workspace.notifications.find((item) => item.employeeId === 'emp-008');
  act(() => workspace.setNotificationReadState('emp-008', employeeBNotice.id, false));
  expect(badge()).toBeNull();

  act(() => {
    workspace.setActorId('emp-001');
    setLoginSession(sessionFor('emp-001'));
  });
  expect(menuTitles()).not.toContain('Employee A notice');
  expect(menuTitles()).not.toContain('Employee B notice');
  expect(badge()).toBeNull();
});

test('returns complete system notification mutation outcomes for the current role', () => {
  expect(system.markNotifications(['NTF-24018'], false).status).toBe('forbidden');
  act(() => setLoginSession(sessionFor('emp-008')));
  expect(system.notifications).toEqual([]);
  expect(system.markNotifications(['NTF-24018'], false).status).toBe('forbidden');
  expect(system.markNotifications(['missing-system-id'], false).status).toBe('not_found');
  expect(system.markNotifications([], false).status).toBe('unchanged');
  expect(system.markNotifications(['NTF-24018'], 'read').status).toBe('unsupported');
});

test('changes one task notification read state only for its signed-in recipient', () => {
  let notification;
  act(() => {
    notification = workspace.addNotification({ employeeId: 'emp-001', title: 'Read-state notice', projectId: 1 });
  });

  let changed;
  act(() => { changed = workspace.setNotificationReadState('emp-001', notification.id, false); });
  expect(changed.status).toBe('success');
  expect(workspace.notifications.find((item) => item.id === notification.id).unread).toBe(false);
  act(() => { changed = workspace.setNotificationReadState('emp-001', notification.id, true); });
  expect(changed.status).toBe('success');
  expect(workspace.notifications.find((item) => item.id === notification.id).unread).toBe(true);
  expect(workspace.setNotificationReadState('emp-008', notification.id, false).status).toBe('forbidden');
  expect(workspace.setNotificationReadState('emp-001', 'missing', false).status).toBe('not_found');
  expect(workspace.setNotificationReadState('emp-001', notification.id, 'read').status).toBe('unsupported');
  expect(workspace.notifications.find((item) => item.id === notification.id).unread).toBe(true);
});

test('authenticated Header ignores mock notifications when updating its live region', async () => {
  expect(trigger().getAttribute('aria-label')).toBe('Notifications');
  expect(badge()).toBeNull();
  expect(live().getAttribute('aria-atomic')).toBe('true');
  expect(live().textContent).toBe('');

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
    expect(badge()).toBeNull();
    expect(live().textContent).toBe('');
    expect(changes).toHaveLength(0);
  } finally {
    observer.disconnect();
  }
});
