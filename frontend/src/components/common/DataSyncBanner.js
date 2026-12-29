// frontend/src/components/common/DataSyncBanner.js — แถบสถานะการเชื่อม server (โหมด api เท่านั้น — โหมด mock ไม่แสดงอะไร)
//
// แสดง: โหลดข้อมูลครั้งแรก · โหลดไม่สำเร็จ (ปุ่มลองใหม่) · บันทึกไม่สำเร็จ (ข้อความไทยจาก server — ข้อมูลถูกโหลดใหม่ให้แล้ว)
// สถานะมาจาก MockDataContext (sync / refreshFromServer / dismissSyncNotice)
import { Alert, Button, Spinner } from 'react-bootstrap';
import { useMockData } from '../../context/MockDataContext';

export default function DataSyncBanner() {
  const { dataSource, sync, refreshFromServer, dismissSyncNotice, projects } = useMockData();
  if (dataSource !== 'api') return null;
  return (
    <div className="data-sync-banner" aria-live="polite">
      {sync.loading && !projects.length && !sync.error && (
        <div className="data-sync-loading small text-muted d-flex align-items-center gap-2 mb-2">
          <Spinner animation="border" size="sm" /> กำลังโหลดข้อมูลจาก server…
        </div>
      )}
      {sync.error && (
        <Alert variant="warning" className="py-2 small d-flex flex-wrap align-items-center gap-2">
          <span>โหลดข้อมูลจาก server ไม่สำเร็จ: {sync.error}</span>
          <Button size="sm" variant="outline-dark" onClick={refreshFromServer}>ลองใหม่</Button>
        </Alert>
      )}
      {sync.notice && (
        <Alert variant="danger" dismissible onClose={dismissSyncNotice} className="py-2 small" role="alert">
          {sync.notice}
        </Alert>
      )}
    </div>
  );
}
