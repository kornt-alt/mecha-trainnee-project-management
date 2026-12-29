// Admin controls for Central Bot topic destinations, event routing, discovery and delivery history.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Form, Spinner, Table } from 'react-bootstrap';
import {
  createCentralDestination, disableCentralDestination, discoverCentralDestinations,
  listCentralDeliveries, listCentralDestinations, listCentralRoutes, saveCentralRoute, updateCentralDestination,
  sendCentralTestMessage, listAmbiguousCentralDeliveries, getCentralDeliveryReconciliation, reconcileCentralDelivery,
} from '../../services/centralTelegramRoutingService';

export default function CentralTelegramRoutingPanel({ onCounts }) {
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
  const [testSendingId, setTestSendingId] = useState(null);
  const [testFeedback, setTestFeedback] = useState(null);
  const [activeTab, setActiveTab] = useState('topics');
  const testSendLock = useRef(false);

  const refresh = useCallback(async (offset = 0) => {
    setLoading(true);
    setError('');
    const results = await Promise.allSettled([
        listCentralDestinations(), listCentralRoutes(), listCentralDeliveries({ limit: 25, offset }),
    ]);
    const failures = [];
    const [destinationResult, routeResult, deliveryResult] = results;
    if (destinationResult.status === 'fulfilled') setDestinations(destinationResult.value.items || []);
    else {
      setDestinations([]);
      failures.push(destinationResult.reason?.message || 'โหลดรายการ Topic ไม่สำเร็จ');
    }
    if (routeResult.status === 'fulfilled') setRoutes(routeResult.value.items || []);
    else {
      setRoutes([]);
      failures.push(routeResult.reason?.message || 'โหลดเส้นทางไม่สำเร็จ');
    }
    if (deliveryResult.status === 'fulfilled') setHistory(deliveryResult.value);
    else {
      setHistory({ items: [], total: 0, offset, limit: 25 });
      failures.push(deliveryResult.reason?.message || 'โหลดประวัติไม่สำเร็จ');
    }
    setError(failures.join(' · '));
    setLoading(false);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const perform = async (operation, successMessage) => {
    setBusy(true); setError(''); setSuccess('');
    try { const value = await operation(); setSuccess(successMessage); await refresh(history.offset); return value; }
    catch (requestError) { setError(requestError.message || 'ดำเนินการไม่สำเร็จ'); return null; }
    finally { setBusy(false); }
  };

  const sendTest = async (destination) => {
    if (testSendLock.current || !destination.isEnabled) return;
    testSendLock.current = true;
    setTestSendingId(destination.id);
    setTestFeedback(null);
    try {
      const response = await sendCentralTestMessage(destination.id);
      if (response?.sent !== true || !response.messageId) throw new Error('Telegram ยังไม่ยืนยันการส่งข้อความ');
      setTestFeedback({ id: destination.id, variant: 'success', message: 'Telegram ยืนยันการส่งแล้ว · Message ID ' + response.messageId });
    } catch (requestError) {
      setTestFeedback({ id: destination.id, variant: 'danger', message: requestError.message || 'ส่งข้อความทดสอบไม่สำเร็จ' });
    } finally {
      testSendLock.current = false;
      setTestSendingId(null);
    }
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

  useEffect(() => {
    onCounts?.(loading || error ? null : {
      topics: destinations.filter((item) => item.isEnabled).length,
      routed: routes.filter((route) => route.destinationIds?.length).length,
      events: routes.length,
    });
  }, [onCounts, loading, error, destinations, routes]);

  return (
    <div className="central-telegram-workspace d-grid gap-3 mt-4">
      <div role="tablist" aria-label="การจัดการ Telegram" className="central-telegram-tabs">
        {[['topics', 'หัวข้อ (Topics)'], ['routing', 'การ route เหตุการณ์'], ['history', 'ประวัติการส่ง'], ['reconciliation', 'รายการกำกวม']].map(([tab, label]) => (
          <Button key={tab} role="tab" aria-selected={activeTab === tab} variant={activeTab === tab ? 'primary' : 'outline-primary'} onClick={() => setActiveTab(tab)}>{label}</Button>
        ))}
      </div>
      {activeTab === 'reconciliation' ? <AmbiguousDeliveriesPanel /> : <>
      {error && <Alert variant="danger" role="alert">{error}</Alert>}
      {success && <Alert variant="success" role="status">{success}</Alert>}
      {activeTab === 'topics' && <Card className="border-0 shadow-sm">
        <Card.Header className="bg-white"><h2 className="h5 mb-0">Supergroup และ Topics</h2></Card.Header>
        <Card.Body>
          <p className="text-muted">เพิ่ม Central Bot เป็นผู้ดูแลกลุ่มพร้อมสิทธิ์ส่งข้อความ Bot API ไม่สามารถแจกแจง Topics ทั้งหมดได้</p>
          <p className="small text-warning-emphasis">ปุ่มทดสอบจะส่งข้อความจริงผ่าน Telegram ไปยัง Topic ที่เลือก และไม่สร้างรายการในประวัติการแจ้งเตือน</p>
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
          {!loading && destinations.length > 0 && !destinations.some((destination) => Boolean(destination.isEnabled)) && <p className="text-warning small mt-3 mb-0">ยังไม่มี Topic ที่เปิดใช้งานสำหรับส่งข้อความทดสอบจริง กรุณาเปิดใช้งานปลายทางก่อน</p>}
          {loading ? <div role="status" className="mt-3"><Spinner size="sm" /> กำลังโหลด...</div> : destinations.length === 0 ? <p className="text-muted mt-3 mb-0">ยังไม่มี Topic ที่เปิดใช้งานสำหรับส่งข้อความทดสอบจริง กรุณาเพิ่มหรือเปิดใช้งาน Topic ก่อน</p> : <Table responsive size="sm" className="mt-3"><thead><tr><th>ชื่อ</th><th>Chat ID</th><th>Thread ID</th><th>สถานะ</th><th>ทดสอบ Bot</th><th /></tr></thead><tbody>{destinations.map((destination) => <tr key={destination.id}><td>{destination.displayName}</td><td>{destination.chatId}</td><td>{destination.messageThreadId}</td><td>{destination.isEnabled ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}</td><td><Button size="sm" variant="outline-primary" disabled={busy || testSendingId !== null || !destination.isEnabled} onClick={() => sendTest(destination)}>{testSendingId === destination.id && <Spinner size="sm" className="me-1" />} {testSendingId === destination.id ? 'กำลังส่งข้อความทดสอบจริง...' : 'ส่งข้อความทดสอบจริง'}</Button>{testFeedback?.id === destination.id && <div className={testFeedback.variant === 'danger' ? 'text-danger small mt-1' : 'text-success small mt-1'} role={testFeedback.variant === 'danger' ? 'alert' : 'status'} aria-live="polite">{testFeedback.message}</div>}</td><td><div className="d-flex gap-1"><Button size="sm" variant="outline-primary" disabled={busy || testSendingId !== null} onClick={() => { setEditingId(destination.id); setForm({ displayName: destination.displayName, chatId: destination.chatId, messageThreadId: String(destination.messageThreadId), description: destination.description || '' }); }}>แก้ไข</Button>{destination.isEnabled && <Button size="sm" variant="outline-danger" disabled={busy || testSendingId !== null} onClick={() => perform(() => disableCentralDestination(destination.id), 'ปิดใช้งาน Topic แล้ว')}>ปิด</Button>}</div></td></tr>)}</tbody></Table>}
        </Card.Body>
      </Card>}
      {activeTab === 'routing' && <Card className="border-0 shadow-sm">
        <Card.Header className="bg-white"><h2 className="h5 mb-0">เส้นทางเหตุการณ์</h2></Card.Header>
        <Card.Body>{routes.map((route) => {
          const enabledDestinations = destinations.filter((item) => item.isEnabled);
          const hasDestination = route.destinationIds?.some((id) => enabledDestinations.some((destination) => Number(destination.id) === Number(id)));
          const hasProducer = route.producerStatus !== 'no_producer';
          return <fieldset key={route.eventType} className="mb-3">
            <legend className="fs-6">{route.categoryLabel && <span className="text-muted">{route.categoryLabel} · </span>}{route.label || route.eventType} <code>{route.eventType}</code></legend>
            {route.description && <p className="small text-muted mb-2">{route.description}</p>}
            {!hasProducer && <Alert variant="warning" className="py-2">ยังไม่มีผู้สร้างเหตุการณ์ใน Backend จึงยังไม่สามารถส่งการแจ้งเตือนประเภทนี้ได้</Alert>}
            <Form.Check type="switch" label="เปิดเส้นทาง" checked={route.enabled !== false} disabled={busy || !hasProducer} onChange={(event) => setRouteEnabled(route.eventType, event.target.checked)} />
            {!hasDestination && <p className="small text-warning mb-2">ยังไม่ได้กำหนดปลายทางสำหรับเหตุการณ์นี้</p>}
            {enabledDestinations.length === 0 ? <div className="text-muted">ยังไม่มี Topic ที่เปิดใช้งาน</div> : enabledDestinations.map((item) => <Form.Check key={item.id} type="checkbox" label={`${item.displayName} · ${item.chatId} · Thread ${item.messageThreadId}`} checked={Boolean(route.destinationIds?.includes(Number(item.id)))} disabled={busy || !hasProducer} onChange={(event) => updateRoute(route.eventType, Number(item.id), event.target.checked)} />)}
          </fieldset>;
        })}</Card.Body>
      </Card>}
      {activeTab === 'history' && <Card className="border-0 shadow-sm">
        <Card.Header className="bg-white d-flex justify-content-between"><h2 className="h5 mb-0">ประวัติการส่ง</h2><Button size="sm" variant="outline-secondary" disabled={loading} onClick={() => refresh(history.offset)}>รีเฟรช</Button></Card.Header>
        <Card.Body>{loading ? <div role="status"><Spinner size="sm" /> กำลังโหลด...</div> : history.items.length === 0 ? <p className="text-muted mb-0">ยังไม่มีรายการส่ง</p> : <><Table responsive><thead><tr><th>เหตุการณ์</th><th>Topic</th><th>สถานะ</th><th>ครั้งที่ส่ง</th><th>ข้อผิดพลาด</th><th>สร้างเมื่อ</th><th>ส่งเมื่อ</th></tr></thead><tbody>{history.items.map((item) => <tr key={item.id}><td>{item.eventType}</td><td>{item.destinationName}</td><td>{item.status}</td><td>{item.attemptCount}</td><td>{item.lastErrorMessage || item.lastErrorCategory || '—'}</td><td>{item.createdAt || '—'}</td><td>{item.deliveredAt || '—'}</td></tr>)}</tbody></Table><div className="d-flex gap-2"><Button size="sm" disabled={!history.offset || loading} onClick={() => refresh(Math.max(0, history.offset - history.limit))}>ก่อนหน้า</Button><Button size="sm" disabled={history.offset + history.limit >= history.total || loading} onClick={() => refresh(history.offset + history.limit)}>ถัดไป</Button></div></>}</Card.Body>
      </Card>}
      </>}
    </div>
  );
}

function AmbiguousDeliveriesPanel() {
  const [page, setPage] = useState({ items: [], total: 0, limit: 25, offset: 0 });
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [decisionType, setDecisionType] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [riskAcknowledged, setRiskAcknowledged] = useState(false);
  const [finalRetryConfirmed, setFinalRetryConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const detailRequest = useRef(0);
  const submitLock = useRef(false);

  const loadPage = useCallback(async (offset = 0) => {
    setLoading(true); setListError('');
    try { setPage(await listAmbiguousCentralDeliveries({ limit: 25, offset })); }
    catch (requestError) { setListError(requestError.status === 401 ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' : requestError.status === 403 ? 'บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ' : requestError.message || 'โหลดรายการกำกวมไม่สำเร็จ'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { loadPage(); }, [loadPage]);

  const loadDetail = useCallback(async (id) => {
    const requestId = ++detailRequest.current;
    setSelectedId(id); setDetail(null); setDetailError(''); setDetailLoading(true); setFeedback(''); setUncertain(false);
    try {
      const result = await getCentralDeliveryReconciliation(id);
      if (requestId === detailRequest.current) setDetail(result);
    } catch (requestError) {
      if (requestId === detailRequest.current) setDetailError(requestError.status === 401 ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' : requestError.status === 403 ? 'บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ' : requestError.message || 'โหลดรายละเอียดไม่สำเร็จ');
    } finally { if (requestId === detailRequest.current) setDetailLoading(false); }
  }, []);

  const submitDecision = async (event) => {
    event.preventDefault();
    if (submitLock.current || submitting || uncertain || !detail || detail.delivery.status !== 'ambiguous') return;
    if (!reason.trim() || (decisionType !== 'manual_retry_authorized' && !confirmed) || (decisionType === 'manual_retry_authorized' && (!riskAcknowledged || !finalRetryConfirmed))) return;
    const latestAttempt = [...detail.attempts].sort((a, b) => Number(b.attemptNumber) - Number(a.attemptNumber))[0];
    if (!latestAttempt?.id) { setFeedback('ไม่พบ Attempt ล่าสุดที่อ้างอิงได้ จึงไม่สามารถบันทึกคำตัดสิน'); return; }
    submitLock.current = true; setSubmitting(true); setFeedback('');
    try {
      const result = await reconcileCentralDelivery(detail.delivery.id, { decisionType, attemptId: latestAttempt.id, reason: reason.trim(), ...(decisionType === 'manual_retry_authorized' ? { confirmDuplicateRisk: true } : {}) });
      await loadPage(page.offset);
      await loadDetail(detail.delivery.id);
      setFeedback(`บันทึกผลจากเซิร์ฟเวอร์แล้ว: ${result.resultingState || result.decisionType || 'สำเร็จ'}`);
      setReason(''); setConfirmed(false); setRiskAcknowledged(false); setFinalRetryConfirmed(false);
    } catch (requestError) {
      const outcomeUncertain = !Number.isInteger(requestError.status) || requestError.status >= 500;
      setUncertain(outcomeUncertain);
      await loadPage(page.offset);
      try { setDetail(await getCentralDeliveryReconciliation(detail.delivery.id)); } catch { /* retain the last known detail and require manual inspection */ }
      setFeedback(outcomeUncertain
        ? 'ผลคำขอยังยืนยันไม่ได้ เครือข่ายหรือเซิร์ฟเวอร์อาจไม่ตอบหลังบันทึกแล้ว ตรวจประวัติและสถานะล่าสุดก่อนดำเนินการต่อ ห้ามส่งซ้ำอัตโนมัติ'
        : requestError.status === 401 ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่'
          : requestError.status === 403 ? 'บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ'
            : requestError.message || 'เซิร์ฟเวอร์ปฏิเสธคำตัดสิน กรุณาตรวจสถานะล่าสุด');
    } finally { submitLock.current = false; setSubmitting(false); }
  };

  const selectedDelivery = detail?.delivery;
  const pages = Math.ceil(page.total / page.limit);
  return <div className="d-grid gap-3">
    <Card className="border-0 shadow-sm"><Card.Header className="bg-white d-flex justify-content-between align-items-center flex-wrap gap-2"><h2 className="h5 mb-0">รายการกำกวม</h2><Button size="sm" variant="outline-secondary" disabled={loading} onClick={() => loadPage(page.offset)}>รีเฟรช</Button></Card.Header><Card.Body>
      <Alert variant="warning">รายการนี้ถูกกักไว้เพราะระบบไม่สามารถยืนยันผลการส่งได้ Telegram อาจรับข้อความแล้ว ห้ามสรุปว่าไม่ส่งเพียงเพราะไม่มีข้อมูลยืนยัน</Alert>
      {listError && <Alert variant="danger" role="alert">{listError}</Alert>}
      {loading ? <div role="status"><Spinner size="sm" /> กำลังโหลดรายการ...</div> : !listError && page.items.length === 0 ? <p className="text-muted mb-0">ไม่มีรายการที่รอตรวจสอบ</p> : page.items.length > 0 && <><Table responsive><thead><tr><th>Delivery</th><th>เหตุการณ์</th><th>ปลายทาง / Thread</th><th>สถานะ</th><th>ครั้งล่าสุด</th><th>หมวดปัญหา</th><th /></tr></thead><tbody>{page.items.map((item) => <tr key={item.id}><td>{item.id}</td><td>{item.eventType}</td><td>{item.destinationName} · {item.chatId} / {item.messageThreadId}</td><td><span className="badge text-bg-warning">{item.status}</span></td><td>{item.attemptCount}</td><td>{item.lastErrorCategory || '—'}</td><td><Button size="sm" variant="outline-primary" onClick={() => loadDetail(item.id)}>ตรวจสอบ</Button></td></tr>)}</tbody></Table><div className="d-flex gap-2 align-items-center"><Button size="sm" disabled={!page.offset || loading} onClick={() => loadPage(Math.max(0, page.offset - page.limit))}>ก่อนหน้า</Button><span>หน้า {Math.floor(page.offset / page.limit) + 1} จาก {Math.max(1, pages)}</span><Button size="sm" disabled={page.offset + page.limit >= page.total || loading} onClick={() => loadPage(page.offset + page.limit)}>ถัดไป</Button></div></>}
    </Card.Body></Card>
    {selectedId && <Card className="border-0 shadow-sm"><Card.Header className="bg-white d-flex justify-content-between"><h2 className="h5 mb-0">รายละเอียด Delivery {selectedId}</h2><Button size="sm" variant="outline-secondary" disabled={detailLoading} onClick={() => loadDetail(selectedId)}>รีเฟรชรายละเอียด</Button></Card.Header><Card.Body>
      {detailLoading ? <div role="status"><Spinner size="sm" /> กำลังโหลดรายละเอียด...</div> : detailError ? <Alert variant="danger" role="alert">{detailError}</Alert> : selectedDelivery && <div className="d-grid gap-3">
        <dl className="row mb-0"><dt className="col-sm-3">สถานะ</dt><dd className="col-sm-9">{selectedDelivery.status}</dd><dt className="col-sm-3">Event</dt><dd className="col-sm-9">{selectedDelivery.eventId} · {selectedDelivery.eventType}</dd><dt className="col-sm-3">ปลายทาง</dt><dd className="col-sm-9">{selectedDelivery.destinationName} · {selectedDelivery.chatId} · Thread {selectedDelivery.messageThreadId}</dd><dt className="col-sm-3">หมวดปัญหา</dt><dd className="col-sm-9">{selectedDelivery.lastErrorCategory || '—'}</dd></dl>
        <Alert variant="warning">ผลการส่งไม่ชัดเจน ข้อความอาจถูก Telegram รับแล้ว การไม่พบข้อความไม่ใช่หลักฐานว่าไม่เคยส่ง</Alert>
        <h3 className="h6">ประวัติ Attempts</h3><Table responsive size="sm"><thead><tr><th>ครั้ง</th><th>ผล</th><th>HTTP</th><th>รหัสผลลัพธ์</th><th>เริ่มส่ง</th><th>เสร็จ</th><th>Lease หมดอายุ</th></tr></thead><tbody>{detail.attempts.map((attempt) => <tr key={attempt.id}><td>{attempt.attemptNumber}</td><td>{attempt.outcome}</td><td>{attempt.httpStatus || '—'}</td><td>{attempt.telegramErrorCode || '—'}</td><td>{attempt.requestStartedAt || '—'}</td><td>{attempt.completedAt || '—'}</td><td>{attempt.leaseExpiresAt || '—'}</td></tr>)}</tbody></Table>
        <h3 className="h6">ประวัติการตรวจสอบ</h3>{detail.reconciliation.length === 0 ? <p className="text-muted">ยังไม่มีคำตัดสิน</p> : <Table responsive size="sm"><thead><tr><th>เวลา</th><th>ผู้ดูแล</th><th>ผล</th><th>เหตุผล</th><th>Attempt</th></tr></thead><tbody>{detail.reconciliation.map((entry) => <tr key={entry.id}><td>{entry.decisionAt}</td><td>{entry.adminUserId}</td><td>{entry.decisionType} · {entry.resultingState}</td><td>{entry.reason}</td><td>{entry.attemptId}</td></tr>)}</tbody></Table>}
        {uncertain && <Alert variant="warning">คำขอก่อนหน้าอาจถูกบันทึกแล้ว ตรวจสถานะและประวัติด้านบนก่อนเลือกการดำเนินการอื่น</Alert>}
        {selectedDelivery.status === 'ambiguous' && !uncertain && <Form onSubmit={submitDecision} className="border rounded p-3 d-grid gap-2"><h3 className="h6">บันทึกคำตัดสิน</h3><Form.Select aria-label="ประเภทคำตัดสิน" value={decisionType} onChange={(event) => { setDecisionType(event.target.value); setConfirmed(false); }} required><option value="">เลือกการดำเนินการ</option><option value="confirmed_delivered">ยืนยันว่าจัดส่งแล้ว</option><option value="delivery_not_found">ตรวจไม่พบข้อความ (คงกักไว้)</option><option value="manual_retry_authorized">อนุมัติส่งซ้ำด้วยตนเอง</option></Form.Select><Form.Control as="textarea" aria-label="เหตุผล" value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} placeholder="เหตุผลประกอบคำตัดสิน" required />{decisionType === 'confirmed_delivered' && <Form.Check type="checkbox" label="ยืนยันว่าพบข้อความในปลายทางที่ถูกต้อง และจะไม่ส่งซ้ำ" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />}{decisionType === 'delivery_not_found' && <Form.Check type="checkbox" label="ยืนยันว่าการไม่พบข้อความไม่ใช่หลักฐานว่า Telegram ไม่เคยรับข้อความ และจะยังไม่ส่งซ้ำ" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />}{decisionType === 'manual_retry_authorized' && <><Alert variant="danger">การส่งซ้ำอาจทำให้ผู้รับได้รับข้อความซ้ำ ต้องตรวจสอบผลกระทบก่อนอนุมัติ</Alert><Form.Check type="checkbox" label="ฉันรับทราบและยอมรับความเสี่ยงข้อความซ้ำ" checked={riskAcknowledged} onChange={(event) => setRiskAcknowledged(event.target.checked)} /><Form.Check type="checkbox" label="ยืนยันขั้นสุดท้าย: อนุญาตให้ Worker ส่งข้อความนี้อีกครั้ง" checked={finalRetryConfirmed} onChange={(event) => setFinalRetryConfirmed(event.target.checked)} /></>}<Button type="submit" disabled={submitting || !decisionType || !reason.trim() || (decisionType !== 'manual_retry_authorized' && !confirmed) || (decisionType === 'manual_retry_authorized' && (!riskAcknowledged || !finalRetryConfirmed))}>{submitting && <Spinner size="sm" className="me-2" />}บันทึกคำตัดสิน</Button></Form>}
        {feedback && <Alert variant={uncertain ? 'warning' : 'success'} role="status">{feedback}</Alert>}
      </div>}
    </Card.Body></Card>}
  </div>;
}
