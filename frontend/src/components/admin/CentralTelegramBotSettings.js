// frontend/src/components/admin/CentralTelegramBotSettings.js — Admin screen for the single Central Telegram Bot.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, Col, Container, Form, Row, Spinner } from 'react-bootstrap';
import './central-telegram-settings.css';
import CentralTelegramRoutingPanel from './CentralTelegramRoutingPanel';
import {
  connectCentralBot,
  disconnectCentralBot,
  getCentralBotStatus,
  replaceCentralBot,
} from '../../services/centralTelegramBotService';

export default function CentralTelegramBotSettings() {
  const [status, setStatus] = useState(null);
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const busyRef = useRef(false);
  const [counts, setCounts] = useState(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setStatus(await getCentralBotStatus());
    } catch (loadError) {
      setStatus(null);
      setError(loadError.message || 'โหลดสถานะ Telegram Bot ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  const saveToken = async (event) => {
    event.preventDefault();
    if (busyRef.current || !token.trim()) return;
    const submittedToken = token;
    setToken('');
    busyRef.current = true;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const result = status?.configured
        ? await replaceCentralBot(submittedToken)
        : await connectCentralBot(submittedToken);
      setStatus(result);
      setSuccess(status?.configured ? 'เปลี่ยน Telegram Bot สำเร็จ' : 'เชื่อมต่อ Telegram Bot สำเร็จ');
    } catch (saveError) {
      setError(saveError.message || 'เชื่อมต่อ Telegram Bot ไม่สำเร็จ');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      setStatus(await disconnectCentralBot());
      setConfirmDisconnect(false);
      setSuccess('ยกเลิกการเชื่อมต่อ Telegram Bot แล้ว');
    } catch (disconnectError) {
      setError(disconnectError.message || 'ยกเลิกการเชื่อมต่อ Telegram Bot ไม่สำเร็จ');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const configured = status?.configured === true;
  const statusText = configured ? 'เชื่อมต่อแล้ว' : status?.status === 'disconnected' ? 'ยกเลิกการเชื่อมต่อแล้ว' : 'ยังไม่ได้เชื่อมต่อ';

  return (
    <Container fluid className="py-4">
      <Row className="justify-content-center">
        <Col xl={8} lg={10}>
          <div className="central-telegram-hero mb-3">
            <div><p className="text-uppercase small fw-semibold mb-1 text-primary">ศูนย์ควบคุมการแจ้งเตือน</p><h1 className="h3 fw-bold mb-1">จัดการ Telegram Bot กลาง</h1><p className="text-muted mb-0">ตั้งค่า Bot กลางสำหรับระบบแจ้งเตือน MECHA</p></div>
            <Badge bg={configured ? 'success' : 'secondary'}>{statusText}</Badge>
          </div>
          <div className="central-telegram-metrics mb-3">
            {[
              ['M12 8V4M5 8h14v11H5zM9 13h.01M15 13h.01', 'การเชื่อมต่อ Bot', statusText, configured ? `@${status.botUsername}` : 'ต้องเชื่อมต่อก่อน'],
              ['M4 5h16v11H9l-5 4z', 'หัวข้อที่เปิดใช้งาน', counts ? `${counts.topics} หัวข้อ` : '—', 'จัดการ Topics และทดสอบการส่ง'],
              ['M6 4v16M6 8h8a4 4 0 0 1 4 4v8M15 17l3 3 3-3', 'เหตุการณ์ที่ route แล้ว', counts ? `${counts.routed} / ${counts.events} เหตุการณ์` : '—', 'เลือก Topic ปลายทางตามเหตุการณ์'],
            ].map(([icon, label, value, hint]) => (
              <Card key={label}><Card.Body>
                <i aria-hidden="true"><svg viewBox="0 0 24 24"><path d={icon} /></svg></i>
                <span>{label}</span><strong>{value}</strong><small>{hint}</small>
              </Card.Body></Card>
            ))}
          </div>
          <Card className="central-telegram-steps mb-3"><Card.Body>
            {[
              ['เชื่อมต่อ Bot', configured ? 'เสร็จแล้ว' : 'เริ่มที่นี่', configured],
              ['เพิ่มหัวข้อ', counts?.topics ? 'เสร็จแล้ว' : 'จัดการได้จากแท็บหัวข้อ', counts?.topics > 0],
              ['route เหตุการณ์', counts?.routed ? 'เสร็จแล้ว' : 'เลือก Topic ปลายทาง', counts?.routed > 0],
            ].map(([label, hint, done], index) => (
              <div key={label} className={done ? 'is-complete' : ''}>
                <b aria-hidden="true">{done ? '✓' : index + 1}</b>
                <p><span>{index + 1}. {label}</span><small>{hint}</small></p>
              </div>
            ))}
          </Card.Body></Card>
          <Card className="central-telegram-bot">
            <Card.Header className="bg-white border-bottom py-3">
              <h2 className="h5 fw-semibold mb-0">การเชื่อมต่อ Bot</h2>
            </Card.Header>
            <Card.Body>
              {loading ? (
                <div role="status" className="d-flex align-items-center gap-2 text-muted">
                  <Spinner size="sm" animation="border" /> กำลังโหลดสถานะ...
                </div>
              ) : error && !status ? (
                <Alert variant="danger" role="alert">
                  {error}
                  <div className="mt-2"><Button variant="outline-danger" size="sm" onClick={loadStatus}>ลองโหลดอีกครั้ง</Button></div>
                </Alert>
              ) : (
                <>
                  <div className="central-telegram-bot-grid">
                  <div className="central-telegram-identity">
                    <div className="d-flex align-items-center gap-2 mb-3">
                      <strong>{status?.displayName || 'Central Bot'}</strong>
                      <Badge bg={configured ? 'success' : 'secondary'}>{statusText}</Badge>
                    </div>
                    {configured && (
                      <dl>
                        <div><dt>ชื่อผู้ใช้ Bot</dt><dd>@{status.botUsername}</dd></div>
                        <div><dt>เวอร์ชัน</dt><dd>{status.botVersion}</dd></div>
                      </dl>
                    )}
                  </div>
                  <Form onSubmit={saveToken}>
                    <Form.Group className="mb-3" controlId="central-telegram-bot-token">
                      <Form.Label>{configured ? 'Token ใหม่สำหรับเปลี่ยน Bot' : 'Telegram Bot Token'}</Form.Label>
                      <Form.Control
                        type="password"
                        autoComplete="new-password"
                        value={token}
                        onChange={(event) => setToken(event.target.value)}
                        placeholder="กรอก Token จาก BotFather"
                        disabled={busy}
                      />
                      <Form.Text className="text-muted">Token จะถูกตรวจสอบกับ Telegram และไม่ถูกแสดงหรือบันทึกในเบราว์เซอร์</Form.Text>
                    </Form.Group>
                    <div className="d-flex flex-wrap gap-2">
                      <Button type="submit" variant="primary" disabled={busy || !token.trim()}>
                        {busy && <Spinner size="sm" animation="border" className="me-2" />}
                        {busy && !confirmDisconnect ? 'กำลังตรวจสอบและบันทึก...' : configured ? 'เปลี่ยน Bot' : 'เชื่อมต่อ Bot'}
                      </Button>
                      {configured && !confirmDisconnect && (
                        <Button type="button" variant="outline-danger" disabled={busy} onClick={() => setConfirmDisconnect(true)}>
                          ยกเลิกการเชื่อมต่อ
                        </Button>
                      )}
                      {configured && confirmDisconnect && (
                        <>
                          <Button type="button" variant="danger" disabled={busy} onClick={disconnect}>
                            {busy && <Spinner size="sm" animation="border" className="me-2" />}
                            {busy ? 'กำลังยกเลิกการเชื่อมต่อ...' : 'ยืนยันยกเลิกการเชื่อมต่อ'}
                          </Button>
                          <Button type="button" variant="outline-secondary" disabled={busy} onClick={() => setConfirmDisconnect(false)}>ยกเลิก</Button>
                        </>
                      )}
                    </div>
                  </Form>
                  </div>
                </>
              )}
              {error && status && <Alert variant="danger" role="alert" className="mt-3 mb-0">{error}</Alert>}
              {success && <Alert variant="success" role="status" className="mt-3 mb-0">{success}</Alert>}
            </Card.Body>
          </Card>
          <CentralTelegramRoutingPanel onCounts={setCounts} />
        </Col>
      </Row>
    </Container>
  );
}
