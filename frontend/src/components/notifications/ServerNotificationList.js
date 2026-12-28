// frontend/src/components/notifications/ServerNotificationList.js — หน้าการแจ้งเตือนของผู้ใช้จากระบบจริง (โหมด api)
//
// NotificationCenter.js เลือก: โหมด api → หน้านี้ · โหมด mock → กล่องแจ้งเตือนตัวอย่างเดิม
// ข้อมูล = useMockData().notifications (โหลดจาก GET /notifications ใน apiSync loadSnapshot) กรองเฉพาะของผู้ใช้ปัจจุบันแบบ Header.js
// "อ่านทั้งหมด" = markNotificationsRead (ส่ง POST /notifications/read-all ผ่านคิวของ context)
import React, { useMemo, useState } from 'react';
import { Button, Card, Form } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { useMockData } from '../../context/MockDataContext';
import { formatThaiDateTime } from '../../utils/notificationCenterUtils';
import { hasAuthenticatedEmployee, useLoginSession } from '../../utils/session';
import { EmptyResults, PageHeading } from './NotificationCenterComponents';

// ปลายทางเมื่อกด — เปิดงาน / โปรเจกต์ / คำขอสมัคร (เหมือนกระดิ่งใน Header.js)
const targetOf = (item) => {
  if (item.projectId) return { to: `/projects/${item.projectId}`, state: item.taskId ? { openTaskId: item.taskId } : undefined };
  if (String(item.title).includes('คำขอสมัครใช้งาน')) return { to: '/admin/users' };
  return null;
};

export default function ServerNotificationList() {
  const { notifications, actorId, markNotificationsRead } = useMockData();
  const loggedIn = hasAuthenticatedEmployee(useLoginSession());
  const [unreadOnly, setUnreadOnly] = useState(false);
  const mine = useMemo(
    () => notifications
      .filter((item) => String(item.employeeId) === String(actorId))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    [notifications, actorId],
  );
  const unread = mine.filter((item) => item.unread).length;
  const shown = unreadOnly ? mine.filter((item) => item.unread) : mine;

  return (
    <div className="notification-page">
      <PageHeading
        title="การแจ้งเตือน"
        description="งานที่มอบให้คุณ ส่งตรวจ อนุมัติ ขอแก้ไข และคำขอสมัครใช้งาน (ผู้ดูแลระบบ)"
        actions={<div className="d-flex flex-wrap gap-2">{loggedIn && <Link to="/notifications/telegram" className="btn btn-sm btn-outline-secondary">ตั้งค่า Telegram</Link>}<Button size="sm" variant="outline-primary" disabled={!unread} onClick={() => markNotificationsRead(actorId)}>อ่านทั้งหมด{unread ? ` (${unread})` : ''}</Button></div>}
      />
      <Card className="notification-panel">
        <div className="notification-toolbar">
          <Form.Check type="switch" id="notification-unread-only" label="เฉพาะที่ยังไม่อ่าน" checked={unreadOnly} onChange={(event) => setUnreadOnly(event.target.checked)} />
        </div>
        {shown.length === 0 ? (
          <EmptyResults title={unreadOnly ? 'ไม่มีแจ้งเตือนที่ยังไม่อ่าน' : 'ยังไม่มีการแจ้งเตือน'} description="แจ้งเตือนใหม่จะขึ้นที่นี่และที่กระดิ่งด้านบน" />
        ) : (
          <ul className="list-unstyled mb-0 server-notification-list">
            {shown.map((item) => {
              const target = targetOf(item);
              const body = (
                <>
                  <span className="d-flex justify-content-between gap-2">
                    <strong className={item.unread ? '' : 'fw-normal'}>{item.unread && <span className="server-notification-dot" aria-label="ยังไม่อ่าน" />}{item.title}</strong>
                    <small className="text-muted text-nowrap">{item.createdAt ? formatThaiDateTime(item.createdAt) : item.time}</small>
                  </span>
                  {item.message && <span className="d-block small text-muted">{item.message}</span>}
                </>
              );
              return (
                <li key={item.id} className={`server-notification-item${item.unread ? ' is-unread' : ''}`}>
                  {target ? <Link to={target.to} state={target.state}>{body}</Link> : <div>{body}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
