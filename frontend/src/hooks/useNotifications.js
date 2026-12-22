// Shares one authenticated, visibility-filtered notification view across the app.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMockData } from '../context/MockDataContext';
import { useNotificationCenter } from '../context/NotificationCenterContext';
import { useLoginSession } from '../utils/session';
import { api } from '../utils/api';
import {
  findNotification, getAllNotifications, getUnreadCount,
  setNotificationReadState,
} from '../utils/notificationAdapter';

export default function useNotifications() {
  const workspace = useMockData();
  const system = useNotificationCenter();
  const session = useLoginSession();
  const sessionEmployeeId = session?.employeeId == null ? null : String(session.employeeId);
  const isBackendMode = Boolean(session?.token);
  const backendKey = isBackendMode ? `${sessionEmployeeId || ''}:${session.token}` : '';
  const [backendState, setBackendState] = useState({ key: '', notifications: [], loading: false, error: '' });
  useEffect(() => {
    if (!isBackendMode) {
      setBackendState({ key: '', notifications: [], loading: false, error: '' });
      return undefined;
    }
    let activeRequest = true;
    setBackendState({ key: backendKey, notifications: [], loading: true, error: '' });
    api.get('/notifications')
      .then((rows) => {
        if (!activeRequest) return;
        if (!Array.isArray(rows)) throw new Error('รูปแบบข้อมูลการแจ้งเตือนไม่ถูกต้อง');
        setBackendState({
          key: backendKey,
          notifications: rows.map((item) => ({
            ...item,
            category: 'workflow',
            source: item.taskId ? 'task' : 'workflow',
            actor: 'MECHA',
            priority: 'normal',
            related: item.projectId || item.taskId ? { projectId: item.projectId, taskId: item.taskId } : null,
          })),
          loading: false,
          error: '',
        });
      })
      .catch((error) => {
        if (activeRequest) setBackendState({ key: backendKey, notifications: [], loading: false, error: error.message || 'โหลดการแจ้งเตือนไม่สำเร็จ' });
      });
    return () => { activeRequest = false; };
  }, [backendKey, isBackendMode]);
  const viewerId = workspace.viewer?.id == null ? null : String(workspace.viewer.id);
  // Treat missing or mismatched identities as unauthenticated for every notification source.
  const identityMatches = Boolean(
    sessionEmployeeId?.trim() && viewerId?.trim() && sessionEmployeeId === viewerId,
  );
  const viewer = identityMatches ? workspace.viewer : null;
  const role = viewer ? (workspace.access?.isAdmin ? 'ADMIN' : viewer.role) : null;
  const active = Boolean(identityMatches && viewer && viewer.isActive !== false);
  const mockNotifications = useMemo(() => getAllNotifications({
    taskNotifications: active ? workspace.notifications : [],
    systemNotifications: active ? system.notifications : [],
    userId: sessionEmployeeId,
    role,
    active,
  }), [workspace.notifications, system.notifications, sessionEmployeeId, role, active]);
  const hasBackendState = isBackendMode && backendState.key === backendKey;
  const notifications = useMemo(
    () => isBackendMode ? (hasBackendState ? backendState.notifications : []) : mockNotifications,
    [isBackendMode, hasBackendState, backendState.notifications, mockNotifications],
  );
  const inFlight = useRef(new Set());

  const setReadState = useCallback((id, unread) => {
    if (isBackendMode) return { status: 'unavailable' };
    if (!active) return { status: 'forbidden' };
    const notification = findNotification(notifications, id);
    return setNotificationReadState(notification, unread, {
      userId: sessionEmployeeId, role, active,
      setTaskNotificationReadState: workspace.setNotificationReadState,
      markSystemNotifications: system.markNotifications,
    });
  }, [notifications, sessionEmployeeId, role, active, isBackendMode, workspace.setNotificationReadState, system.markNotifications]);

  const markOpened = useCallback((id) => {
    if (isBackendMode) return { status: 'unavailable' };
    if (!active) return { status: 'forbidden' };
    const notification = findNotification(notifications, id);
    if (!notification) return { status: 'not_found' };
    if (!notification.unread) return { status: 'unchanged' };
    if (inFlight.current.has(notification.id)) return { status: 'unchanged' };
    inFlight.current.add(notification.id);
    try { return setReadState(notification.id, false); }
    finally { inFlight.current.delete(notification.id); }
  }, [notifications, setReadState, isBackendMode, active]);

  return {
    notifications, unreadCount: getUnreadCount(notifications), setReadState, markOpened,
    isBackendMode, loading: isBackendMode && (!hasBackendState || backendState.loading),
    error: isBackendMode && hasBackendState ? backendState.error : '',
  };
}
