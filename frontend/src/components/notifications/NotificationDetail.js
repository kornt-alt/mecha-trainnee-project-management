// Notification detail with explicit read-state actions and adjacent-item navigation.
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card } from 'react-bootstrap';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import useNotifications from '../../hooks/useNotifications';
import { useMockData } from '../../context/MockDataContext';
import { filterAndPaginate, formatThaiDateTime } from '../../utils/notificationCenterUtils';
import { ArrowUpRight, Check, ChevronLeft, ChevronRight } from '../common/Icons';
import { PageHeading, PriorityBadge } from './NotificationCenterComponents';

export default function NotificationDetail() {
  const { notificationId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { notifications, markOpened, setReadState, isBackendMode, loading, error } = useNotifications();
  const { projects: mockProjects, tasks: mockTasks } = useMockData();
  const projects = isBackendMode ? [] : mockProjects;
  const tasks = isBackendMode ? [] : mockTasks;
  const notification = notifications.find((item) => String(item.id) === String(notificationId));
  const [mutationMessage, setMutationMessage] = useState('');
  useEffect(() => {
    if (isBackendMode || !notification?.unread) return;
    const result = markOpened(notification.id);
    if (!['success', 'unchanged'].includes(result.status)) setMutationMessage('ทำเครื่องหมายว่าอ่านแล้วไม่สำเร็จ กรุณาลองอีกครั้ง');
  }, [notification?.id, notification?.unread, markOpened, isBackendMode]);
  const search = searchParams.get('q') || '';
  const priority = searchParams.get('priority') || '';
  // ชื่อ param ต้องตรงกับที่ NotificationCenter updateFilters({ readStatus }) เขียนลง URL
  const readStatus = searchParams.get('readStatus') || '';
  const filtered = useMemo(() => filterAndPaginate(notifications, {
    search,
    searchFields: ['id', 'title', 'message', 'category', 'source', 'actor'],
    filters: { priority, readStatus },
    pageSize: Math.max(1, notifications.length),
  }).filteredItems, [notifications, search, priority, readStatus]);
  const currentIndex = filtered.findIndex((item) => String(item.id) === String(notificationId));
  const previous = currentIndex > 0 ? filtered[currentIndex - 1] : null;
  const next = currentIndex >= 0 && currentIndex < filtered.length - 1 ? filtered[currentIndex + 1] : null;
  const listSearch = searchParams.toString();
  const listTarget = { pathname: '/notifications', search: listSearch ? `?${listSearch}` : '' };

  if (loading) return <div className="notification-page" role="status">กำลังโหลดการแจ้งเตือน…</div>;
  if (error) return <div className="notification-page" role="alert">โหลดการแจ้งเตือนจาก Backend ไม่สำเร็จ: {error}</div>;

  if (!notification) {
    return (
      <div className="notification-page">
        <PageHeading title="ไม่พบการแจ้งเตือน" description="รายการนี้ไม่มีอยู่ หรือคุณไม่มีสิทธิ์เข้าถึง" />
        <Button as={Link} to={listTarget} variant="outline-primary">กลับศูนย์การแจ้งเตือน</Button>
      </div>
    );
  }

  const openAdjacent = (item) => item && navigate({ pathname: `/notifications/${item.id}`, search: listSearch ? `?${listSearch}` : '' });
  const taskTarget = notification.source === 'task' ? notification.related : null;
  const relatedProject = taskTarget?.projectId && projects.find((project) => String(project.id) === String(taskTarget.projectId));
  const relatedTask = taskTarget?.taskId && tasks.find((task) => String(task.id) === String(taskTarget.taskId) && String(task.projectId) === String(taskTarget.projectId));
  const markUnread = () => {
    const result = setReadState(notification.id, true);
    setMutationMessage(['success', 'unchanged'].includes(result.status) ? '' : 'เปลี่ยนสถานะการอ่านไม่สำเร็จ');
  };

  return (
    <div className="notification-page">
      <PageHeading
        title="รายละเอียดการแจ้งเตือน"
        description={`รหัส ${notification.id} · ${notification.createdAt ? formatThaiDateTime(notification.createdAt) : '—'}`}
        actions={(
          <div className="d-flex gap-2">
            <Button variant="outline-secondary" size="sm" disabled={!previous} onClick={() => openAdjacent(previous)} aria-label="รายการก่อนหน้า"><ChevronLeft size={16} /></Button>
            <Button variant="outline-secondary" size="sm" disabled={!next} onClick={() => openAdjacent(next)} aria-label="รายการถัดไป"><ChevronRight size={16} /></Button>
          </div>
        )}
      />
      <Button as={Link} to={listTarget} variant="link" className="notification-back-link"><ChevronLeft size={15} /> กลับรายการแจ้งเตือน</Button>
      <Card className="notification-detail-card">
        <div className="notification-detail-topline">
          <PriorityBadge priority={notification.priority} />
          <span className={`read-state ${notification.unread ? 'is-unread' : ''}`}>{notification.unread ? 'ยังไม่อ่าน' : 'อ่านแล้ว'}</span>
        </div>
        <h2>{notification.title}</h2>
        <p className="notification-detail-message">{notification.message}</p>
        <dl className="notification-detail-grid">
          <div><dt>หมวดหมู่</dt><dd>{notification.category}</dd></div>
          <div><dt>แหล่งที่มา</dt><dd>{notification.source}</dd></div>
          <div><dt>ผู้เกี่ยวข้อง</dt><dd>{notification.actor}</dd></div>
          <div><dt>วันที่แจ้ง</dt><dd>{formatThaiDateTime(notification.createdAt)}</dd></div>
          <div><dt>รหัสการแจ้งเตือน</dt><dd>{notification.id}</dd></div>
        </dl>
        {notification.related?.incidentId && (
          <Alert variant="light" className="notification-related-record">
            <div><strong>เหตุการณ์ที่เกี่ยวข้อง</strong><span className="d-block small text-muted">{notification.related.incidentId}</span></div>
            <Button as={Link} to={`/security/incidents/${notification.related.incidentId}`} size="sm" variant="outline-primary">เปิดเหตุการณ์ <ArrowUpRight size={14} /></Button>
          </Alert>
        )}
        {notification.related?.exportId && (
          <Alert variant="light" className="notification-related-record">
            <div><strong>แพ็กเกจส่งออกที่เกี่ยวข้อง</strong><span className="d-block small text-muted">{notification.related.exportId}</span></div>
            <Button as={Link} to={`/exports/${notification.related.exportId}`} size="sm" variant="outline-primary">ดูแพ็กเกจ <ArrowUpRight size={14} /></Button>
          </Alert>
        )}
        <div className="notification-detail-actions">
          {notification.source === 'task' && isBackendMode && notification.related?.projectId && notification.related?.taskId && (
            <Button as={Link} to={{ pathname: `/projects/${notification.related.projectId}`, search: `?taskId=${encodeURIComponent(notification.related.taskId)}` }} variant="outline-primary">เปิดงานที่เกี่ยวข้อง <ArrowUpRight size={15} /></Button>
          )}
          {notification.source === 'task' && isBackendMode && (!notification.related?.projectId || !notification.related?.taskId) && <span className="small text-muted">ไม่พบรหัสโปรเจกต์หรืองานที่เกี่ยวข้อง</span>}
          {notification.source === 'task' && !isBackendMode && (relatedProject && relatedTask
            ? <Button as={Link} to={{ pathname: `/projects/${relatedProject.id}`, search: `?taskId=${encodeURIComponent(relatedTask.id)}` }} variant="outline-primary">เปิดงานที่เกี่ยวข้อง <ArrowUpRight size={15} /></Button>
            : <span className="small text-muted">ไม่พบโปรเจกต์หรืองานที่เกี่ยวข้อง</span>)}
          {!notification.unread && !isBackendMode && <Button variant="outline-primary" onClick={markUnread}><Check size={15} /> ทำเครื่องหมายว่ายังไม่อ่าน</Button>}
        </div>
        {isBackendMode && <Alert variant="info" role="status">การเปลี่ยนสถานะอ่าน/ยังไม่อ่านยังไม่รองรับในโหมด Backend</Alert>}
        {mutationMessage && <Alert variant="warning" role="status">{mutationMessage}</Alert>}
      </Card>
    </div>
  );
}
