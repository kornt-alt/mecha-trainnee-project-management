// frontend/src/components/Header.js — แถบ Header ด้านบน แสดงเวลา/วันที่ปัจจุบัน และการแจ้งเตือนของระบบ
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Dropdown } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { Clock, Bell, ChevronDown } from './common/Icons';
import CalendarDropdown from './common/CalendarDropdown';
import useNotifications from '../hooks/useNotifications';
import { getRecentNotifications } from '../utils/notificationAdapter';
import { formatThaiDateTime } from '../utils/notificationCenterUtils';

const RECENT_LIMIT = 5;

export default function Header() {
  const [currentTime, setCurrentTime] = useState(new Date());
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const { notifications, unreadCount } = useNotifications();
  const recentNotifications = useMemo(() => getRecentNotifications(notifications, RECENT_LIMIT), [notifications]);

  const previousUnreadCount = useRef(unreadCount);
  const [unreadAnnouncement, setUnreadAnnouncement] = useState('');
  useEffect(() => {
    if (previousUnreadCount.current === unreadCount) return;
    previousUnreadCount.current = unreadCount;
    setUnreadAnnouncement(`${unreadCount} unread ${unreadCount === 1 ? 'notification' : 'notifications'}`);
  }, [unreadCount]);

  useEffect(() => {
    // อัปเดตเวลานาฬิกาทุกวินาทีเพื่อให้เวลาตรงกับปัจจุบันเสมอ
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // จัดรูปแบบวันที่และเวลาแบบภาษาไทยที่เป็นทางการ สบายตา
  const formatDateTime = (date) => {
    const thaiMonths = [
      'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
      'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
    ];
    const day = date.getDate();
    const month = thaiMonths[date.getMonth()];
    const year = date.getFullYear() + 543; // แปลงปีเป็น พ.ศ. ตามมาตรฐานเอกสารไทย
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');

    return {
      dateStr: `${day} ${month} ${year}`,
      timeStr: `${hours}:${minutes}:${seconds}`,
    };
  };

  const { dateStr, timeStr } = formatDateTime(currentTime);



  return (
    <header className="app-header">
      <div className="header-left">
        <span className="system-pill">MECHA Project Management</span>
      </div>

      <div className="header-right">
        {/* วันที่และเวลาปัจจุบัน พร้อมปุ่มเปิดปฏิทินแบบเต็ม */}
        <div className="header-clock-container position-relative">
          <button
            type="button"
            className={`header-clock-btn ${isCalendarOpen ? 'active' : ''}`}
            onClick={() => setIsCalendarOpen((prev) => !prev)}
            onMouseDown={(e) => e.stopPropagation()}
            aria-expanded={isCalendarOpen}
            aria-haspopup="dialog"
            title="คลิกเพื่อเปิดดูปฏิทินแบบเต็มและรายการกำหนดส่ง"
          >
            <Clock size={16} className="clock-icon" />
            <span className="clock-date">{dateStr}</span>
            <span className="clock-divider">|</span>
            <span className="clock-time">{timeStr} น.</span>
            <ChevronDown
              size={14}
              className={`clock-chevron ${isCalendarOpen ? 'rotate-180' : ''}`}
            />
          </button>

          <CalendarDropdown
            isOpen={isCalendarOpen}
            onClose={() => setIsCalendarOpen(false)}
            currentTime={currentTime}
          />
        </div>

        {/* กระดิ่งแจ้งเตือน (Notifications) */}
        <Dropdown align="end" className="header-dropdown">
          <Dropdown.Toggle variant="light" className="header-icon-btn position-relative" id="dropdown-notifications" aria-label="Notifications">
            <Bell size={18} />
            {unreadCount > 0 && (
              <span className="notification-badge" aria-hidden="true">
                {unreadCount}
              </span>
            )}
          </Dropdown.Toggle>

          <Dropdown.Menu className="notifications-menu shadow-sm">
            <div className="notifications-header d-flex justify-content-between align-items-center px-3 py-2 border-bottom">
              <span className="fw-semibold text-ink">การแจ้งเตือน</span>
            </div>
            <div className="notifications-list">
              {recentNotifications.map((item) => (
                <Dropdown.Item
                  as={Link}
                  to={`/notifications/${item.id}`}
                  key={item.id}
                  className={`notification-item px-3 py-2 border-bottom ${item.unread ? 'unread' : ''}`}
                >
                  <div className="d-flex justify-content-between align-items-baseline gap-2">
                    <span className="notification-title fw-medium">{item.title}</span>
                    <span className="notification-time">{item.createdAt ? formatThaiDateTime(item.createdAt) : '—'}</span>
                  </div>
                  <p className="notification-desc mb-0 small text-muted">{item.message}</p>
                </Dropdown.Item>
              ))}
              {!recentNotifications.length && <div className="px-3 py-3 small text-muted">ยังไม่มีการแจ้งเตือน</div>}
            </div>
            <div className="notifications-footer border-top px-3 py-2">
              <Dropdown.Item as={Link} to="/notifications" className="p-0 text-primary fw-semibold">ดูการแจ้งเตือนทั้งหมด</Dropdown.Item>
            </div>
          </Dropdown.Menu>
        </Dropdown>
        <span className="visually-hidden" aria-live="polite" aria-atomic="true">
          {unreadAnnouncement}
        </span>
      </div>
    </header>
  );
}
