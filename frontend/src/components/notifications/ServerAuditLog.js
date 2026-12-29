// frontend/src/components/notifications/ServerAuditLog.js — บันทึกการตรวจสอบจริงจาก backend (GET /logs · ADMIN) ใช้ในโหมด api
//
// AuditLog.js เลือก: โหมด api → หน้านี้ · โหมด mock → หน้าข้อมูลตัวอย่างเดิม
// แถวเขียนโดย backend เอง (users.logAction) — login / login ผิด / สมัคร / อนุมัติ / แก้ผู้ใช้ / โครงองค์กร / ล้าง DB · อ่านอย่างเดียว
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Form, InputGroup, Table } from 'react-bootstrap';
import { api } from '../../utils/api';
import { formatThaiDateTime } from '../../utils/notificationCenterUtils';
import { Search } from '../common/Icons';
import { EmptyResults, PageHeading } from './NotificationCenterComponents';

const PAGE_SIZE = 50;
// ชื่อเหตุการณ์ภาษาไทย — action ที่ไม่มีในนี้แสดงรหัสเดิม
export const LOG_ACTION_LABELS = {
  LOGIN_SUCCESS: 'เข้าสู่ระบบ',
  LOGIN_CARD_SUCCESS: 'เข้าสู่ระบบด้วยบัตร',
  LOGIN_FAILED: 'เข้าสู่ระบบไม่สำเร็จ',
  LOGOUT: 'ออกจากระบบ',
  REGISTER: 'สมัครใช้งาน',
  REGISTER_REQUEST: 'สมัครใช้งาน (รออนุมัติ)',
  USER_CREATE: 'เพิ่มผู้ใช้',
  USER_UPDATE: 'แก้ข้อมูลผู้ใช้',
  USER_APPROVE: 'อนุมัติผู้สมัคร',
  USER_REJECT: 'ปฏิเสธผู้สมัคร',
  ORG_CREATE: 'เพิ่มโครงองค์กร',
  ORG_UPDATE: 'แก้โครงองค์กร',
  ORG_DELETE: 'ลบโครงองค์กร',
  DB_RESET: 'ล้างฐานข้อมูล',
};
// ตัวกรอง = action ขึ้นต้นด้วย (backend กรองแบบ LIKE 'xxx%')
const FILTERS = [
  ['', 'ทุกเหตุการณ์'],
  ['LOGIN_FAILED', 'เข้าสู่ระบบไม่สำเร็จ'],
  ['LOGIN_', 'เข้าสู่ระบบทั้งหมด'],
  ['REGISTER', 'สมัครใช้งาน'],
  ['USER_', 'จัดการผู้ใช้'],
  ['ORG_', 'โครงองค์กร'],
];
const TARGET_LABELS = { USER: 'ผู้ใช้', DIVISION: 'Division', SECTION: 'Section', TEAM: 'ทีม', SYSTEM: 'ระบบ' };

const buildUrl = ({ q, action, before }) => {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (q) params.set('q', q);
  if (action) params.set('action', action);
  if (before) params.set('before', String(before));
  return `/logs?${params.toString()}`;
};

export default function ServerAuditLog() {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [state, setState] = useState({ items: [], hasMore: false, loading: true, error: '' });
  const requestRef = useRef(0); // กันผลค้นหาเก่ามาทับผลใหม่ (พิมพ์เร็ว)

  // โหลดหน้าแรกใหม่เมื่อคำค้น / ตัวกรองเปลี่ยน — หน่วง 300ms ระหว่างพิมพ์
  useEffect(() => {
    const id = ++requestRef.current;
    setState((previous) => ({ ...previous, loading: true, error: '' }));
    const timer = setTimeout(() => {
      api.get(buildUrl({ q: search.trim(), action }))
        .then((data) => { if (id === requestRef.current) setState({ items: data.items, hasMore: data.hasMore, loading: false, error: '' }); })
        .catch((err) => { if (id === requestRef.current) setState({ items: [], hasMore: false, loading: false, error: err.message }); });
    }, search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [search, action]);

  const loadMore = async () => {
    const id = requestRef.current;
    const last = state.items[state.items.length - 1];
    setState((previous) => ({ ...previous, loading: true }));
    try {
      const data = await api.get(buildUrl({ q: search.trim(), action, before: last?.id }));
      if (id === requestRef.current) setState((previous) => ({ items: [...previous.items, ...data.items], hasMore: data.hasMore, loading: false, error: '' }));
    } catch (err) {
      if (id === requestRef.current) setState((previous) => ({ ...previous, loading: false, error: err.message }));
    }
  };

  return (
    <div className="notification-page">
      <PageHeading
        title="บันทึกการตรวจสอบ"
        description="เหตุการณ์จากระบบจริง — การเข้าสู่ระบบ การสมัคร การอนุมัติ การแก้ผู้ใช้ และโครงองค์กร (ใหม่ → เก่า)"
        actions={<span className="append-only-label">บันทึกเพิ่มต่อท้าย</span>}
      />
      <Card className="notification-panel">
        <div className="notification-toolbar audit-toolbar">
          <InputGroup className="notification-search">
            <InputGroup.Text><Search size={16} /></InputGroup.Text>
            <Form.Control type="search" aria-label="ค้นหาบันทึก" placeholder="ค้นหารหัสผู้ใช้ เหตุการณ์ หรือรายละเอียด" value={search} onChange={(event) => setSearch(event.target.value)} />
          </InputGroup>
          <Form.Select aria-label="กรองประเภทเหตุการณ์" value={action} onChange={(event) => setAction(event.target.value)}>
            {FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Form.Select>
        </div>
        {state.error && <Alert variant="danger" className="m-3 py-2" role="alert">{state.error}</Alert>}
        <div className="table-responsive notification-standard-table audit-table">
          <Table hover className="mb-0 align-middle">
            <thead><tr><th>เวลา</th><th>เหตุการณ์</th><th>เป้าหมาย</th><th>รายละเอียด</th></tr></thead>
            <tbody>
              {state.items.map((record) => (
                <tr key={record.id} data-log-action={record.action}>
                  <td data-label="เวลา">{formatThaiDateTime(record.createdAt)}</td>
                  <td data-label="เหตุการณ์">
                    <span className={`record-title${record.action === 'LOGIN_FAILED' ? ' text-danger' : ''}`}>{LOG_ACTION_LABELS[record.action] || record.action}</span>
                    <span className="record-subtitle">#{record.id}</span>
                  </td>
                  <td data-label="เป้าหมาย">{record.targetId ? `${TARGET_LABELS[record.targetType] || record.targetType} ${record.targetId}` : '—'}</td>
                  <td data-label="รายละเอียด">{record.comment || '—'}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          {!state.loading && !state.error && !state.items.length && <EmptyResults title="ไม่พบรายการบันทึก" />}
        </div>
        <div className="notification-list-footer">
          <span className="small text-muted">{state.loading ? 'กำลังโหลด…' : `แสดง ${state.items.length} รายการ`}</span>
          {state.hasMore && <Button size="sm" variant="outline-primary" onClick={loadMore} disabled={state.loading}>โหลดเพิ่ม</Button>}
        </div>
      </Card>
    </div>
  );
}
