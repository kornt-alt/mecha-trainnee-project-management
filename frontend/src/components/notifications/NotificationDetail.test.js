// Verifies visibility, source-aware opening, and mutation outcomes for notification detail.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import NotificationDetail from './NotificationDetail';
import useNotifications from '../../hooks/useNotifications';

jest.mock('../../hooks/useNotifications');
jest.mock('../../context/MockDataContext', () => ({
  useMockData: () => ({ projects: [{ id: 'p1', name: 'Project' }], tasks: [{ id: 't1', projectId: 'p1' }] }),
}));
jest.mock('../common/Icons', () => ({
  ArrowUpRight: () => null, Check: () => null, ChevronLeft: () => null, ChevronRight: () => null,
}));
jest.mock('./NotificationCenterComponents', () => ({
  PageHeading: ({ children, title }) => <div>{title}{children}</div>,
  PriorityBadge: () => null,
}));
jest.mock('react-bootstrap', () => ({
  Alert: ({ children }) => <div>{children}</div>,
  Button: ({ children, as: Component = 'button', to, onClick }) => <Component to={to} href={typeof to === 'string' ? to : to ? `${to.pathname}${to.search || ''}` : undefined} onClick={onClick}>{children}</Component>,
  Card: ({ children }) => <section>{children}</section>,
}));
jest.mock('react-router-dom', () => ({
  Link: ({ children, to }) => <a href={typeof to === 'string' ? to : to ? `${to.pathname}${to.search || ''}` : undefined}>{children}</a>,
  useNavigate: () => jest.fn(),
  useParams: () => ({ notificationId: 'task:t1' }),
  useSearchParams: () => [new URLSearchParams()],
}));

let root;
let container;
let state;

beforeEach(() => {
  state = {
    notifications: [{ id: 'task:t1', source: 'task', sourceId: 't1', title: 'Task notice', message: 'Open task', category: 'task_update', priority: 'normal', actor: null, createdAt: null, unread: true, related: { projectId: 'p1', taskId: 't1' } }],
    markOpened: jest.fn(() => ({ status: 'success' })),
    setReadState: jest.fn(() => ({ status: 'success' })),
    isBackendMode: false, loading: false, error: '',
  };
  useNotifications.mockReturnValue(state);
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

test('resolves a visible unread task notification and dispatches its source mutation', () => {
  act(() => root.render(<NotificationDetail />));
  expect(container.textContent).toContain('Task notice');
  expect(state.markOpened).toHaveBeenCalledWith('task:t1');
});

test('does not display an unavailable notification', () => {
  useNotifications.mockReturnValue({ ...state, notifications: [] });
  act(() => root.render(<NotificationDetail />));
  expect(container.textContent).toContain('ไม่พบการแจ้งเตือน');
  expect(state.markOpened).not.toHaveBeenCalled();
});

test.each(['unchanged', 'forbidden', 'not_found', 'unsupported', 'error'])('does not treat %s as a successful open mutation', (status) => {
  state.markOpened.mockReturnValue({ status });
  act(() => root.render(<NotificationDetail />));
  expect(state.markOpened).toHaveBeenCalledWith('task:t1');
  if (status !== 'unchanged') expect(container.textContent).toContain('ทำเครื่องหมายว่าอ่านแล้วไม่สำเร็จ');
  expect(state.notifications[0].unread).toBe(true);
  expect(container.querySelector('.read-state').textContent).toBe('ยังไม่อ่าน');
});

test('backend notification details do not resolve links or mutate unread mock records', () => {
  state.isBackendMode = true;
  act(() => root.render(<NotificationDetail />));
  expect(container.textContent).toContain('เปิดงานที่เกี่ยวข้อง');
  expect(container.textContent).toContain('การเปลี่ยนสถานะอ่าน/ยังไม่อ่านยังไม่รองรับ');
  expect(container.querySelector('a[href^="/projects/p1"]')).not.toBeNull();
  expect(state.markOpened).not.toHaveBeenCalled();
});

test('backend notification detail exposes loading and API error states', () => {
  useNotifications.mockReturnValue({ ...state, notifications: [], isBackendMode: true, loading: true });
  act(() => root.render(<NotificationDetail />));
  expect(container.textContent).toContain('กำลังโหลดการแจ้งเตือน');
  useNotifications.mockReturnValue({ ...state, notifications: [], isBackendMode: true, loading: false, error: 'Backend unavailable' });
  act(() => root.render(<NotificationDetail />));
  expect(container.textContent).toContain('Backend unavailable');
});

test('Backend task notification uses API-provided project and task IDs for a safe deep link', () => {
  useNotifications.mockReturnValue({
    ...state,
    isBackendMode: true,
    notifications: [{ id: 'task:t1', source: 'task', related: { projectId: 2, taskId: 3 }, title: 'Backend task', unread: false }],
  });
  act(() => root.render(<NotificationDetail />));
  const link = [...container.querySelectorAll('a')].find((item) => item.textContent.includes('เปิดงานที่เกี่ยวข้อง'));
  expect(link).not.toBeNull();
  expect(container.innerHTML).toContain('/projects/2');
  expect(container.innerHTML).toContain('taskId=3');
});
