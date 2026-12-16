// Admin controls for Central Bot topic destinations, event routing, discovery and delivery history.
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Spinner, Table } from 'react-bootstrap';
import {
  createCentralDestination, disableCentralDestination, discoverCentralDestinations,
  listCentralDeliveries, listCentralDestinations, listCentralRoutes, saveCentralRoute, updateCentralDestination,
} from '../../services/centralTelegramRoutingService';

const EVENT_LABELS = {
  TASK_ASSIGNED: 'มอบหมายงาน', TASK_REASSIGNED: 'มอบหมายงานใหม่',
  TASK_SUBMITTED_FOR_REVIEW: 'ส่งงานให้ตรวจ', TASK_APPROVED: 'อนุมัติงาน',
  TASK_REVISION_REQUESTED: 'ขอให้แก้ไขงาน',
};

export default function CentralTelegramRoutingPanel() {
  const [destinations, setDestinations] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [history, setHistory] = useState({ items: [], total: 0, offset: 0 });
  const [form, setForm] = useState({ displayName: '', chatId: '', messageThreadId: '', description: '' });
  const [editingId, setEditingId] = useState(null);
  const [discovered, setDiscovered] = useState([]);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const refresh = useCallback(async (offset = 0) => {
    setLoading(true); setError('');
    try {
      const [destinationResult, routeResult, deliveryResult] = await Promise.all([
        listCentralDestinations(), listCentralRoutes(), listCentralDeliveries({ limit: 25, offset }),
      ]);
      setDestinations(destinationResult.items || []); setRoutes(routeResult.items || []); setHistory(deliveryResult);
    } catch (loadError) { setError(loadError.message || 'โหลดการตั้งค่าไม่สำเร็จ'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const perform = async (operation, successMessage) => {
    setBusy(true); setError(''); setSuccess('');
    try { const value = await operation(); setSuccess(successMessage); await refresh(history.offset); return value; }
    catch (requestError) { setError(requestError.message || 'ดำเนินการไม่สำเร็จ'); return null; }
    finally { setBusy(false); }
  };

  const discover = async () => {
    const response = await perform(discoverCentralDestinations, 'อ่านรายการจาก Telegram แล้ว');
    if (response) { setDiscovered(response.items || []); setNote(response.note || ''); }
  };

  const saveNew = async (event) => {
    event.preventDefault();
    const saved = await perform(() => editingId
      ? updateCentralDestination(editingId, { ...form, isEnabled: true })
      : createCentralDestination(form), editingId ? 'บันทึก Topic แล้ว' : 'เพิ่ม Topic ปลายทางแล้ว');
    if (saved) { setForm({ displayName: '', chatId: '', messageThreadId: '', description: '' }); setEditingId(null); }
  };

  const updateRoute = async (eventType, destinationId, checked) => {
    const current = routes.find((item) => item.eventType === eventType);
    const selected = new Set(current?.destinationIds || []);
    if (checked) selected.add(destinationId); else selected.delete(destinationId);
    await perform(() => saveCentralRoute(eventType, { destinationIds: [...selected], enabled: current?.enabled !== false }), 'บันทึกเส้นทางแจ้งเตือนแล้ว');
  };

  const setRouteEnabled = async (eventType, enabled) => {
    const current = routes.find((route) => route.eventType === eventType);
    await perform(() => saveCentralRoute(eventType, { destinationIds: current?.destinationIds || [], enabled }), 'บันทึกสถานะเส้นทางแล้ว');
  };

  return (
    <div className="d-grid gap-3 mt-4">
      {error && <Alert variant="danger" role="alert">{error}</Alert>}
      {success && <Alert variant="success" role="status">{success}</Alert>}
      <Card className="border-0 shadow-sm">
        <Card.Header className="bg-white"><h2 className="h5 mb-0">Supergroup และ Topics</h2></Card.Header>
        <Card.Body>
          <p className="text-muted">เพิ่ม Central Bot เป็นผู้ดูแลกลุ่มพร้อมสิทธิ์ส่งข้อความ Bot API ไม่สามารถแจกแจง Topics ทั้งหมดได้</p>
          <Button variant="outline-primary" disabled={busy} onClick={discover}>{busy && <Spinner size="sm" className="me-2" />}ค้นหากลุ่ม/Topic จากข้อความล่าสุด</Button>
          {note && <p className="small text-muted mt-2 mb-0">{note}</p>}
          {discovered.length > 0 && <Table responsive size="sm" className="mt-3"><thead><tr><th>กลุ่ม</th><th>Chat ID</th><th>Thread ID</th><th /></tr></thead><tbody>{discovered.map((item) => <tr key={`${item.chatId}:${item.messageThreadId || 'group'}`}><td>{item.topicName || item.chatTitle}</td><td>{item.chatId}</td><td>{item.messageThreadId || 'ไม่พบ Topic ID'}</td><td>{item.messageThreadId && <Button size="sm" variant="link" onClick={() => setForm({ displayName: item.topicName || item.chatTitle, chatId: item.chatId, messageThreadId: item.messageThreadId, description: '' })}>ใช้ข้อมูลนี้</Button>}</td></tr>)}</tbody></Table>}
          <Form className="row g-2 mt-2" onSubmit={saveNew}>
            <Form.Group className="col-md-3"><Form.Label>ชื่อ Topic</Form.Label><Form.Control required maxLength={120} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></Form.Group>
            <Form.Group className="col-md-3"><Form.Label>Supergroup Chat ID</Form.Label><Form.Control required value={form.chatId} onChange={(e) => setForm({ ...form, chatId: e.target.value })} /></Form.Group>
            <Form.Group className="col-md-2"><Form.Label>Topic Thread ID</Form.Label><Form.Control required value={form.messageThreadId} onChange={(e) => setForm({ ...form, messageThreadId: e.target.value })} /></Form.Group>
            <Form.Group className="col-md-3"><Form.Label>รายละเอียด</Form.Label><Form.Control maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Form.Group>
            <div className="col-md-1 d-flex align-items-end gap-1"><Button type="submit" disabled={busy}>{editingId ? 'บันทึก' : 'เพิ่ม'}</Button>{editingId && <Button type="button" variant="outline-secondary" onClick={() => { setEditingId(null); setForm({ displayName: '', chatId: '', messageThreadId: '', description: '' }); }}>ยกเลิก</Button>}</div>
          </Form>
          {loading ? <div role="status" className="mt-3"><Spinner size="sm" /> กำลังโหลด...</div> : destinations.length === 0 ? <p className="text-muted mt-3 mb-0">ยังไม่มี Topic ปลายทาง</p> : <Table responsive size="sm" className="mt-3"><thead><tr><th>ชื่อ</th><th>Chat ID</th><th>Thread ID</th><th>สถานะ</th><th /></tr></thead><tbody>{destinations.map((destination) => <tr key={destination.id}><td>{destination.displayName}</td><td>{destination.chatId}</td><td>{destination.messageThreadId}</td><td>{destination.isEnabled ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}</td><td><div className="d-flex gap-1"><Button size="sm" variant="outline-primary" disabled={busy} onClick={() => { setEditingId(destination.id); setForm({ displayName: destination.displayName, chatId: destination.chatId, messageThreadId: String(destination.messageThreadId), description: destination.description || '' }); }}>แก้ไข</Button>{destination.isEnabled && <Button size="sm" variant="outline-danger" disabled={busy} onClick={() => perform(() => disableCentralDestination(destination.id), 'ปิดใช้งาน Topic แล้ว')}>ปิด</Button>}</div></td></tr>)}</tbody></Table>}
        </Card.Body>
      </Card>
      <Card className="border-0 shadow-sm">
        <Card.Header className="bg-white"><h2 className="h5 mb-0">เส้นทางเหตุการณ์</h2></Card.Header>
        <Card.Body>{Object.entries(EVENT_LABELS).map(([eventType, label]) => <fieldset key={eventType} className="mb-3"><legend className="fs-6">{label} <code>{eventType}</code></legend><Form.Check type="switch" label="เปิดเส้นทาง" checked={routes.find((route) => route.eventType === eventType)?.enabled !== false} disabled={busy} onChange={(event) => setRouteEnabled(eventType, event.target.checked)} />{destinations.filter((item) => item.isEnabled).length === 0 ? <div className="text-muted">ยังไม่มี Topic ที่เปิดใช้งาน</div> : destinations.filter((item) => item.isEnabled).map((item) => <Form.Check key={item.id} type="checkbox" label={item.displayName} checked={Boolean(routes.find((route) => route.eventType === eventType)?.destinationIds?.includes(Number(item.id)))} disabled={busy} onChange={(event) => updateRoute(eventType, Number(item.id), event.target.checked)} />)}</fieldset>)}</Card.Body>
      </Card>
      <Card className="border-0 shadow-sm">
        <Card.Header className="bg-white d-flex justify-content-between"><h2 className="h5 mb-0">ประวัติการส่ง</h2><Button size="sm" variant="outline-secondary" disabled={loading} onClick={() => refresh(history.offset)}>รีเฟรช</Button></Card.Header>
        <Card.Body>{loading ? <div role="status"><Spinner size="sm" /> กำลังโหลด...</div> : history.items.length === 0 ? <p className="text-muted mb-0">ยังไม่มีรายการส่ง</p> : <><Table responsive><thead><tr><th>เหตุการณ์</th><th>Topic</th><th>สถานะ</th><th>ครั้งที่ส่ง</th><th>ข้อผิดพลาด</th><th>สร้างเมื่อ</th><th>ส่งเมื่อ</th></tr></thead><tbody>{history.items.map((item) => <tr key={item.id}><td>{item.eventType}</td><td>{item.destinationName}</td><td>{item.status}</td><td>{item.attemptCount}</td><td>{item.lastErrorMessage || item.lastErrorCategory || '—'}</td><td>{item.createdAt || '—'}</td><td>{item.deliveredAt || '—'}</td></tr>)}</tbody></Table><div className="d-flex gap-2"><Button size="sm" disabled={!history.offset || loading} onClick={() => refresh(Math.max(0, history.offset - history.limit))}>ก่อนหน้า</Button><Button size="sm" disabled={history.offset + history.limit >= history.total || loading} onClick={() => refresh(history.offset + history.limit)}>ถัดไป</Button></div></>}</Card.Body>
      </Card>
    </div>
  );
}
