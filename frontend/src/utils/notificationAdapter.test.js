// Tests source normalization, shared selectors, and mutation dispatch for notifications.
import {
  findNotification,
  getAllNotifications,
  getRecentNotifications,
  getUnreadCount,
  getUnreadNotifications,
  setNotificationReadState,
} from './notificationAdapter';

describe('notification adapter', () => {
  const taskA = { id: 1, employeeId: 'emp-1', title: 'Task notice', unread: true, projectId: 9, taskId: 4, createdAt: '2026-12-01T10:00:00Z' };
  const systemA = { id: 1, title: 'System notice', unread: false, category: 'security', createdAt: '2026-12-02T10:00:00Z', visibility: { roles: ['ADMIN'] } };

  it('normalizes mixed sources with namespaced IDs and preserves source records', () => {
    const notifications = getAllNotifications({ taskNotifications: [taskA], systemNotifications: [systemA], userId: 'emp-1', role: 'ADMIN' });
    expect(notifications.map((item) => item.id)).toEqual(['system:1', 'task:1']);
    expect(notifications[0].source).toBe('system');
    expect(notifications[1].source).toBe('task');
    expect(notifications[0].original).toBe(systemA);
    expect(notifications[1].original).toBe(taskA);
    expect(systemA).toEqual({ id: 1, title: 'System notice', unread: false, category: 'security', createdAt: '2026-12-02T10:00:00Z', visibility: { roles: ['ADMIN'] } });
    expect(taskA).toEqual({ id: 1, employeeId: 'emp-1', title: 'Task notice', unread: true, projectId: 9, taskId: 4, createdAt: '2026-12-01T10:00:00Z' });
  });

  it('provides recent, unread, count, and source-aware lookup selectors', () => {
    const notifications = getAllNotifications({ taskNotifications: [taskA], systemNotifications: [systemA], userId: 'emp-1', role: 'ADMIN' });
    expect(getRecentNotifications(notifications, 1)).toEqual([notifications[0]]);
    expect(getUnreadNotifications(notifications).map((item) => item.id)).toEqual(['task:1']);
    expect(getUnreadCount(notifications)).toBe(1);
    expect(findNotification(notifications, 'task:1')).toBe(notifications[1]);
    expect(findNotification(notifications, '1')).toBeNull();
  });

  it('keeps missing and invalid timestamps absent and sorts timestamped records first', () => {
    const notifications = getAllNotifications({
      taskNotifications: [taskA, { id: 2, employeeId: 'emp-1', title: 'No time', unread: true, time: 'not-an-ISO-date' }],
      systemNotifications: [{ id: 3, category: 'personal', title: 'Invalid time', createdAt: 'invalid', visibility: { userIds: ['emp-1'] } }, { ...systemA, category: 'personal', visibility: { userIds: ['emp-1'] } }],
      userId: 'emp-1', role: 'USER',
    });
    expect(notifications.map((item) => item.id)).toEqual(['system:1', 'task:1', 'task:2', 'system:3']);
    expect(notifications.find((item) => item.id === 'task:2').createdAt).toBeNull();
    expect(notifications.find((item) => item.id === 'system:3').createdAt).toBeNull();
  });

  it('isolates task notifications by user and handles empty collections', () => {
    const taskOther = { id: 2, employeeId: 'emp-2', title: 'Private', unread: true };
    expect(getAllNotifications({ taskNotifications: [taskA, taskOther], userId: 'emp-2' }).map((item) => item.title)).toEqual(['Private']);
    expect(getAllNotifications({ taskNotifications: [taskA] })).toEqual([]);
    expect(getAllNotifications().length).toBe(0);
    expect(getUnreadCount([])).toBe(0);
    expect(getRecentNotifications([], 5)).toEqual([]);
  });

  it('hides system notifications without a matching recipient or role visibility rule', () => {
    const security = { ...systemA, visibility: { roles: ['ADMIN'] } };
    const privateForOne = { ...systemA, id: 2, category: 'personal', visibility: { userIds: ['emp-1'] } };
    expect(getAllNotifications({ systemNotifications: [security], userId: 'emp-1', role: 'USER' })).toEqual([]);
    expect(getAllNotifications({ systemNotifications: [security], userId: 'emp-1', role: 'ADMIN' })).toHaveLength(1);
    expect(getAllNotifications({ systemNotifications: [privateForOne], userId: 'emp-1', role: 'USER' })).toHaveLength(1);
    expect(getAllNotifications({ systemNotifications: [privateForOne], userId: 'emp-2', role: 'USER' })).toEqual([]);
    const unknown = { ...systemA, category: 'unknown' };
    delete unknown.visibility;
    expect(getAllNotifications({ systemNotifications: [unknown], userId: 'emp-1', role: 'ADMIN' })).toEqual([]);
  });

  it('preserves legacy mock records but hides categories without explicit recipient visibility', () => {
    const legacy = [
      { id: 'sec', category: 'ความปลอดภัย' },
      { id: 'audit', category: 'บันทึกระบบ' },
      { id: 'export', category: 'การส่งออกข้อมูล' },
      { id: 'permission', category: 'การเปลี่ยนแปลงสิทธิ์' },
    ];
    const visible = getAllNotifications({ systemNotifications: legacy, userId: 'emp-admin', role: 'ADMIN' });
    expect(visible).toEqual([]);
    expect(legacy.every((item) => !Object.prototype.hasOwnProperty.call(item, 'visibility'))).toBe(true);
  });

  it('rejects duplicate source IDs without returning ambiguous notifications', () => {
    expect(() => getAllNotifications({ taskNotifications: [taskA, { ...taskA }], userId: 'emp-1' }))
      .toThrow('Duplicate task notification ID: 1');
    expect(() => getAllNotifications({ systemNotifications: [systemA, { ...systemA }], userId: 'emp-1', role: 'ADMIN' }))
      .toThrow('Duplicate system notification ID: 1');
    expect(() => getAllNotifications({ taskNotifications: [taskA], systemNotifications: [systemA], userId: 'emp-1', role: 'ADMIN' }))
      .not.toThrow();
  });

  it('dispatches read and unread changes only to the matching source mutation', () => {
    const notifications = getAllNotifications({ taskNotifications: [taskA], systemNotifications: [systemA], userId: 'emp-1', role: 'ADMIN' });
    const setTaskNotificationReadState = jest.fn(() => ({ status: 'success' }));
    const markSystemNotifications = jest.fn(() => ({ status: 'success' }));
    const actions = { userId: 'emp-1', role: 'ADMIN', setTaskNotificationReadState, markSystemNotifications };

    expect(setNotificationReadState(notifications[1], false, actions).status).toBe('success');
    expect(setTaskNotificationReadState).toHaveBeenCalledWith('emp-1', 1, false);
    expect(markSystemNotifications).not.toHaveBeenCalled();
    expect(setNotificationReadState(notifications[0], true, actions).status).toBe('success');
    expect(markSystemNotifications).toHaveBeenCalledWith([1], true, { userId: 'emp-1', role: 'ADMIN' });
    expect(setTaskNotificationReadState).toHaveBeenCalledTimes(1);
  });

  it('reports unsupported or rejected mutations instead of claiming success', () => {
    const notifications = getAllNotifications({ taskNotifications: [taskA], systemNotifications: [systemA], userId: 'emp-1', role: 'ADMIN' });
    expect(setNotificationReadState(notifications[0], false, { userId: 'emp-1', role: 'ADMIN' }).status).toBe('unsupported');
    expect(setNotificationReadState(null, false).status).toBe('not_found');
    expect(setNotificationReadState(notifications[1], false, {
      userId: 'emp-1',
      role: 'ADMIN',
      setTaskNotificationReadState: jest.fn(() => ({ status: 'forbidden' })),
    }).status).toBe('forbidden');
    expect(setNotificationReadState(notifications[1], 'read', { userId: 'emp-1', role: 'ADMIN', setTaskNotificationReadState: jest.fn() }).status).toBe('unsupported');
    expect(setNotificationReadState(notifications[0], false, { userId: 'emp-2', role: 'USER', markSystemNotifications: jest.fn() }).status).toBe('forbidden');
  });

  it.each(['success', 'unchanged', 'not_found', 'forbidden', 'unsupported', 'error'])('preserves the explicit mutation outcome %s', (status) => {
    const task = getAllNotifications({ taskNotifications: [taskA], userId: 'emp-1' })[0];
    expect(setNotificationReadState(task, false, {
      userId: 'emp-1',
      setTaskNotificationReadState: jest.fn(() => ({ status })),
    })).toEqual({ status });
  });

  it('converts thrown source mutation failures to an error outcome', () => {
    const task = getAllNotifications({ taskNotifications: [taskA], userId: 'emp-1' })[0];
    expect(setNotificationReadState(task, false, {
      userId: 'emp-1',
      setTaskNotificationReadState: () => { throw new Error('mutation failed'); },
    }).status).toBe('error');
  });
});
