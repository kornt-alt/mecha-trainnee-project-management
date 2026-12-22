// Normalizes independently owned notification sources for shared frontend selectors.
import { getVisibleSystemNotifications, hasUniqueNotificationIds, canViewSystemNotification } from './notificationVisibility';

const SOURCE_PREFIX = {
  task: 'task:',
  system: 'system:',
};

const sourceKey = (source, id) => `${SOURCE_PREFIX[source]}${String(id)}`;
const validTimestamp = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

function normalizeTaskNotification(record) {
  return {
    id: sourceKey('task', record.id),
    source: 'task',
    sourceId: record.id,
    category: record.category || 'task_update',
    priority: record.priority || 'normal',
    title: record.title || '',
    message: record.message || '',
    createdAt: validTimestamp(record.createdAt),
    unread: Boolean(record.unread),
    actor: record.actor || null,
    related: { projectId: record.projectId ?? null, taskId: record.taskId ?? null },
    original: record,
  };
}

function normalizeSystemNotification(record) {
  return {
    id: sourceKey('system', record.id),
    source: 'system',
    sourceId: record.id,
    category: record.category || 'system',
    priority: record.priority || 'normal',
    title: record.title || '',
    message: record.message || '',
    createdAt: validTimestamp(record.createdAt),
    unread: Boolean(record.unread),
    actor: record.actor || null,
    related: {
      incidentId: record.incidentId ?? null,
      exportId: record.exportId ?? null,
    },
    original: record,
  };
}

/** Returns a source-preserving, user-scoped notification view model ordered newest first. */
export function getAllNotifications({ taskNotifications = [], systemNotifications = [], userId, role, active = true } = {}) {
  hasUniqueNotificationIds(taskNotifications, 'task');
  const tasks = taskNotifications
    .filter((record) => userId !== undefined && userId !== null && String(record.employeeId) === String(userId))
    .map(normalizeTaskNotification);
  const systems = getVisibleSystemNotifications(systemNotifications, { userId, role, active }).map(normalizeSystemNotification);

  return [...tasks, ...systems].sort((a, b) => {
    if (a.createdAt && b.createdAt) return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (a.createdAt) return -1;
    if (b.createdAt) return 1;
    return 0;
  });
}

export function getRecentNotifications(notifications, limit = 5) {
  const safeLimit = Math.max(0, Number(limit) || 0);
  return notifications.slice(0, safeLimit);
}

export function getUnreadNotifications(notifications) {
  return notifications.filter((notification) => notification.unread);
}

export function getUnreadCount(notifications) {
  return getUnreadNotifications(notifications).length;
}

export function findNotification(notifications, id) {
  return notifications.find((notification) => notification.id === String(id)) || null;
}

/** Dispatches only to the mutation owned by the notification's source. */
export function setNotificationReadState(notification, unread, actions = {}) {
  if (!notification) return { status: 'not_found' };
  if (typeof unread !== 'boolean') return { status: 'unsupported' };
  if (!['task', 'system'].includes(notification.source)) return { status: 'unsupported' };
  if (notification.source === 'system' && !canViewSystemNotification(notification.original, {
    userId: actions.userId, role: actions.role, active: actions.active,
  })) return { status: 'forbidden' };
  const action = notification.source === 'task' ? actions.setTaskNotificationReadState : actions.markSystemNotifications;
  if (typeof action !== 'function') return { status: 'unsupported' };

  try {
    const result = notification.source === 'task'
      ? action(actions.userId, notification.sourceId, unread)
      : action([notification.sourceId], unread, { userId: actions.userId, role: actions.role });
    const status = typeof result === 'string' ? result : result?.status;
    if (['success', 'unchanged', 'not_found', 'forbidden', 'unsupported', 'error'].includes(status)) return { status };
    return { status: 'error' };
  } catch (error) {
    return { status: 'error', error };
  }
}
