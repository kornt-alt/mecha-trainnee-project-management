// Verifies the shared notification hook fails closed when session and viewer identities disagree.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import useNotifications from './useNotifications';
import { useMockData } from '../context/MockDataContext';
import { useNotificationCenter } from '../context/NotificationCenterContext';
import { useLoginSession } from '../utils/session';
import { api } from '../utils/api';

jest.mock('../context/MockDataContext');
jest.mock('../context/NotificationCenterContext');
jest.mock('../utils/session');
jest.mock('../utils/api', () => ({ api: { get: jest.fn() } }));

let result;
function Probe() {
  result = useNotifications();
  return null;
}

test.each([
  { description: 'mismatched identities', sessionId: 'emp-1', viewerId: 'emp-2' },
  { description: 'missing session identity', sessionId: null, viewerId: 'emp-1' },
  { description: 'missing viewer identity', sessionId: 'emp-1', viewerId: null },
])('fails closed for $description without exposing either source or permitting mutations', ({ sessionId, viewerId }) => {
  const previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const setTaskNotificationReadState = jest.fn(() => ({ status: 'success' }));
  const markSystemNotifications = jest.fn(() => ({ status: 'success' }));
  useLoginSession.mockReturnValue(sessionId ? { employeeId: sessionId } : null);
  useMockData.mockReturnValue({
    viewer: viewerId ? { id: viewerId, role: 'ADMIN', isActive: true } : null,
    access: { isAdmin: true },
    notifications: [
      { id: 'task-1', employeeId: 'emp-1', title: 'Session employee notice', unread: true },
      { id: 'task-2', employeeId: 'emp-2', title: 'Other employee notice', unread: true },
    ],
    setNotificationReadState: setTaskNotificationReadState,
  });
  useNotificationCenter.mockReturnValue({
    notifications: [{
      id: 'system-1', category: 'security', title: 'Admin-only notice', unread: true,
      visibility: { userIds: ['emp-1'], roles: ['ADMIN'] },
    }],
    markNotifications: markSystemNotifications,
  });

  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    act(() => root.render(<Probe />));
    expect(result.notifications).toEqual([]);
    expect(result.unreadCount).toBe(0);
    expect(result.notifications.some((item) => item.title === 'Other employee notice')).toBe(false);
    expect(result.notifications.some((item) => item.title === 'Admin-only notice')).toBe(false);
    expect(result.setReadState('task:task-1', false).status).toBe('forbidden');
    expect(result.markOpened('system:system-1').status).toBe('forbidden');
    expect(setTaskNotificationReadState).not.toHaveBeenCalled();
    expect(markSystemNotifications).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
});


test('Backend Mode reads only authenticated API notifications and never mutates mock notifications', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const setTaskNotificationReadState = jest.fn(() => ({ status: 'success' }));
  const markSystemNotifications = jest.fn(() => ({ status: 'success' }));
  useLoginSession.mockReturnValue({ token: 'user-jwt', employeeId: 'emp-1', role: 'USER' });
  useMockData.mockReturnValue({
    viewer: { id: 'emp-1', role: 'USER', isActive: true }, access: {},
    notifications: [{ id: 'mock-notice', title: 'Mock-only notice', unread: true }],
    setNotificationReadState: setTaskNotificationReadState,
  });
  useNotificationCenter.mockReturnValue({ notifications: [{ id: 'demo-notice', title: 'Demo notice', unread: true }], markNotifications: markSystemNotifications });
  api.get.mockResolvedValue([{ id: 18, userid: 'emp-1', title: 'Backend notice', message: 'Persisted', projectId: 2, taskId: 3, unread: true, createdAt: '2026-12-15T00:00:00Z' }]);

  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => { root.render(<Probe />); await Promise.resolve(); });
    expect(api.get).toHaveBeenCalledWith('/notifications');
    expect(result.notifications.map((item) => item.title)).toEqual(['Backend notice']);
    expect(result.setReadState(18, false)).toEqual({ status: 'unavailable' });
    expect(setTaskNotificationReadState).not.toHaveBeenCalled();
    expect(markSystemNotifications).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

test('Backend notification API errors do not fall back to mock or demo notifications', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  useLoginSession.mockReturnValue({ token: 'user-jwt', employeeId: 'emp-1', role: 'USER' });
  useMockData.mockReturnValue({ viewer: { id: 'emp-1', role: 'USER', isActive: true }, access: {}, notifications: [{ id: 99, title: 'Mock fallback', unread: true }] });
  useNotificationCenter.mockReturnValue({ notifications: [{ id: 100, title: 'Demo fallback', unread: true }] });
  api.get.mockRejectedValue(new Error('notification API unavailable'));
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => { root.render(<Probe />); await Promise.resolve(); });
    expect(result.notifications).toEqual([]);
    expect(result.error).toBe('notification API unavailable');
  } finally {
    act(() => root.unmount());
  }
});
