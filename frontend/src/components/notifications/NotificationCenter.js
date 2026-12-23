// Notification inbox with URL-backed search, filters, pagination, selection, and bulk actions.
import React, { useMemo } from 'react';
import { Button, Card, Form, InputGroup } from 'react-bootstrap';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import useNotifications from '../../hooks/useNotifications';
import { filterAndPaginate, formatThaiDateTime, updateSearchParams } from '../../utils/notificationCenterUtils';
import { CircleAlert, Search } from '../common/Icons';
import { EmptyResults, PageHeading, PaginationControl, PriorityBadge } from './NotificationCenterComponents';

const PAGE_SIZE = 8;

export default function NotificationCenter() {
  const { notifications, unreadCount, isBackendMode, loading, error } = useNotifications();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get('q') || '';
  const priority = searchParams.get('priority') || '';
  // ⚠️ ชื่อ param ต้องตรงกับที่ updateFilters({ readStatus }) เขียนลง URL (เดิมอ่าน 'read' ตัวกรองจึงไม่ทำงาน)
  const readStatus = searchParams.get('readStatus') || '';
  const requestedPage = Number(searchParams.get('page')) || 1;

  const result = useMemo(() => filterAndPaginate(notifications, {
    search,
    searchFields: ['id', 'title', 'message', 'category', 'source', 'actor'],
    filters: { priority, readStatus },
    page: requestedPage,
    pageSize: PAGE_SIZE,
  }), [notifications, search, priority, readStatus, requestedPage]);

  const updateFilters = (updates) => setSearchParams(updateSearchParams(
    searchParams,
    Object.prototype.hasOwnProperty.call(updates, 'page') ? updates : { ...updates, page: null },
  ));
  const clearFilters = () => setSearchParams(new URLSearchParams());


  return (
    <div className="notification-page">
      <PageHeading
        title="ศูนย์การแจ้งเตือน"
        description="ติดตามรายการแจ้งเตือน จัดลำดับความสำคัญ และตรวจสอบรายละเอียดที่เกี่ยวข้อง"
        actions={(
          <div className="d-flex align-items-center gap-3">
            <Button as={Link} to="/notifications/telegram" variant="outline-primary" size="sm">
              {isBackendMode ? 'ตั้งค่า Telegram' : 'ตั้งค่า Telegram (MOCK)'}
            </Button>
            <div className="notification-unread-summary"><span className="unread-count">{unreadCount}</span><span>ยังไม่อ่าน</span></div>
          </div>
        )}
      />

      {loading && <div className="py-3" role="status">กำลังโหลดการแจ้งเตือน…</div>}
      {error && <div className="alert alert-danger" role="alert">โหลดการแจ้งเตือนจาก Backend ไม่สำเร็จ: {error}</div>}
      {!loading && !error && <Card className="notification-panel">
        <div className="notification-toolbar">
          <InputGroup className="notification-search">
            <InputGroup.Text><Search size={16} /></InputGroup.Text>
            <Form.Control
              type="search"
              aria-label="ค้นหาการแจ้งเตือน"
              placeholder="ค้นหาหัวข้อ รายละเอียด หรือผู้เกี่ยวข้อง"
              value={search}
              onChange={(event) => updateFilters({ q: event.target.value })}
            />
          </InputGroup>
          <Form.Select aria-label="กรองตามความสำคัญ" value={priority} onChange={(event) => updateFilters({ priority: event.target.value })}>
            <option value="">ทุกระดับความสำคัญ</option>
            <option value="urgent">เร่งด่วน</option>
            <option value="high">สูง</option>
            <option value="normal">ปกติ</option>
          </Form.Select>
          <Form.Select aria-label="กรองตามสถานะการอ่าน" value={readStatus} onChange={(event) => updateFilters({ readStatus: event.target.value })}>
            <option value="">ทุกสถานะ</option>
            <option value="unread">ยังไม่อ่าน</option>
            <option value="read">อ่านแล้ว</option>
          </Form.Select>
        </div>

        <div className="notification-table-wrap">
          <div className="notification-table" role="table" aria-label="รายการแจ้งเตือน">
            <div className="notification-row notification-table-head" role="row">
              <div role="columnheader">รายการ</div>
              <div role="columnheader">ความสำคัญ</div>
              <div role="columnheader">วันที่แจ้ง</div>
              <div role="columnheader">สถานะ</div>
            </div>
            {result.items.map((item) => (
              <div className={`notification-row ${item.unread ? 'is-unread' : ''}`} role="row" key={item.id}>
                <div className="notification-main-cell" role="cell">
                  {item.unread && <span className="notification-unread-mark" aria-label="ยังไม่อ่าน" />}
                  <div className="notification-title-wrap">
                    <Link className="notification-item-link" to={{ pathname: `/notifications/${item.id}`, search: location.search }}>{item.title}</Link>
                    <p>{item.message}</p>
                    <span className="notification-source">{item.category} · {item.source} · {item.actor || '—'}</span>
                  </div>
                </div>
                <div className="notification-priority-cell" role="cell"><PriorityBadge priority={item.priority} /></div>
                <div className="notification-date-cell" role="cell">{formatThaiDateTime(item.createdAt)}</div>
                <div className="notification-read-cell" role="cell"><span className={`read-state ${item.unread ? 'is-unread' : ''}`}>{item.unread ? 'ยังไม่อ่าน' : 'อ่านแล้ว'}</span></div>
              </div>
            ))}
          </div>
          {!result.items.length && (
            <EmptyResults
              title={notifications.length ? 'ไม่พบการแจ้งเตือนที่ตรงกับเงื่อนไข' : 'ยังไม่มีการแจ้งเตือน'}
              description={notifications.length ? 'ลองปรับคำค้นหาหรือตัวกรอง แล้วค้นหาอีกครั้ง' : (isBackendMode ? 'รายการแจ้งเตือนจะแสดงเมื่อมีเหตุการณ์ในระบบ' : 'รายการแจ้งเตือนตัวอย่างจะแสดงที่นี่เมื่อมีข้อมูล')}
            />
          )}
        </div>

        <div className="notification-list-footer">
          <span className="small text-muted">แสดง {result.items.length ? (result.currentPage - 1) * PAGE_SIZE + 1 : 0}–{Math.min(result.currentPage * PAGE_SIZE, result.totalItems)} จาก {result.totalItems} รายการ</span>
          {result.pageCount > 1 && <PaginationControl currentPage={result.currentPage} pageCount={result.pageCount} totalItems={result.totalItems} onPageChange={(page) => updateFilters({ page })} />}
          {(search || priority || readStatus) && <Button variant="link" size="sm" onClick={clearFilters}>ล้างตัวกรอง</Button>}
        </div>
      </Card>}

      <div className="notification-helper-line"><CircleAlert size={15} /> รายการที่มีจุดสีน้ำเงินยังไม่ได้อ่าน</div>

    </div>
  );
}
