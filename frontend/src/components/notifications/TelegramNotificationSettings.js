// frontend/src/components/notifications/TelegramNotificationSettings.js — Manage Telegram settings through the authenticated API.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, Form, Spinner, Table } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { useLoginSession } from '../../utils/session';
import {
  TELEGRAM_DELIVERY_STATUSES,
  TELEGRAM_EVENT_LABELS,
  TELEGRAM_EVENT_TYPES,
  TELEGRAM_LINK_STATUSES,
} from '../../utils/telegramNotificationRules';
import * as telegramApi from '../../services/telegram/telegramApiService';
import { formatThaiDateTime } from '../../utils/notificationCenterUtils';
import { ChevronLeft } from '../common/Icons';
import { PageHeading } from './NotificationCenterComponents';

const LINK_STATUS_BADGE = {
  [TELEGRAM_LINK_STATUSES.NOT_CONNECTED]: { bg: 'secondary', label: 'ยังไม่เชื่อมต่อ' },
  [TELEGRAM_LINK_STATUSES.PENDING]: { bg: 'warning', label: 'รอการยืนยัน' },
  [TELEGRAM_LINK_STATUSES.CONNECTED]: { bg: 'success', label: 'เชื่อมต่อแล้ว' },
  [TELEGRAM_LINK_STATUSES.DISCONNECTED]: { bg: 'secondary', label: 'ตัดการเชื่อมต่อแล้ว' },
  [TELEGRAM_LINK_STATUSES.EXPIRED]: { bg: 'danger', label: 'ลิงก์หมดอายุ' },
  [TELEGRAM_LINK_STATUSES.FAILED]: { bg: 'danger', label: 'เชื่อมต่อไม่สำเร็จ' },
};

const LINK_EXPIRY_PRECISION_MS = 1000;

function timestamp(value) {
  const result = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(result) ? result : null;
}

function sameLinkExpiry(first, second) {
  const firstTime = timestamp(first);
  const secondTime = timestamp(second);
  return firstTime !== null && secondTime !== null
    && Math.abs(firstTime - secondTime) < LINK_EXPIRY_PRECISION_MS;
}

function validTelegramDeepLink(value, botUsername) {
  if (typeof value !== 'string' || !botUsername) return '';
  try {
    const url = new URL(value);
    const expectedPath = '/' + String(botUsername).replace(/^@/, '');
    const startPayloads = url.searchParams.getAll('start');
    const parameterNames = Array.from(url.searchParams.keys());
    if (url.protocol !== 'https:' || url.hostname !== 't.me' || url.port
      || url.username || url.password || url.pathname.toLowerCase() !== expectedPath.toLowerCase()
      || startPayloads.length !== 1 || !/^[A-Za-z0-9_-]{16,128}$/.test(startPayloads[0])
      || parameterNames.length !== 1 || url.hash) return '';
    return url.toString();
  } catch {
    return '';
  }
}

const DELIVERY_STATUS_BADGE = {
  [TELEGRAM_DELIVERY_STATUSES.EVENT_CREATED]: { bg: 'secondary', label: 'รอส่ง' },
  [TELEGRAM_DELIVERY_STATUSES.ATTEMPTED]: { bg: 'info', label: 'กำลังส่ง' },
  [TELEGRAM_DELIVERY_STATUSES.RETRIED]: { bg: 'warning', label: 'รอส่งซ้ำ' },
  [TELEGRAM_DELIVERY_STATUSES.SUCCEEDED]: { bg: 'success', label: 'สำเร็จ' },
  [TELEGRAM_DELIVERY_STATUSES.FAILED]: { bg: 'danger', label: 'ล้มเหลว' },
};

export default function TelegramNotificationSettings() {
  const session = useLoginSession();
  const authenticated = Boolean(session?.token);
  const [bot, setBot] = useState(null);
  const [linkState, setLinkState] = useState({ status: TELEGRAM_LINK_STATUSES.NOT_CONNECTED });
  const [preferences, setPreferences] = useState({});
  const [history, setHistory] = useState([]);
  const [botToken, setBotToken] = useState('');
  const [deepLinkUrl, setDeepLinkUrl] = useState('');
  const deepLinkExpiresAtRef = useRef(null);
  const [isLoading, setIsLoading] = useState(authenticated);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [updatingPref, setUpdatingPref] = useState(null);
  const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const testMessageInFlightRef = useRef(false);
  const linkCreateInFlightRef = useRef(false);
  const linkPollInFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const refreshAll = useCallback(async () => {
    if (!authenticated) {
      setIsLoading(false);
      return;
    }
    const sequence = ++requestSeqRef.current;
    setIsLoading(true);
    try {
      const [nextBot, nextLink, nextPreferences, nextHistory] = await Promise.all([
        telegramApi.getBot(),
        telegramApi.getLinkStatus(),
        telegramApi.getPreferences(),
        telegramApi.getDeliveryHistory(),
      ]);
      if (!mountedRef.current || sequence !== requestSeqRef.current) return;
      setBot(nextBot);
      const resolvedLink = nextLink || { status: TELEGRAM_LINK_STATUSES.NOT_CONNECTED };
      setLinkState(resolvedLink);
      if (deepLinkExpiresAtRef.current && (resolvedLink.status !== TELEGRAM_LINK_STATUSES.PENDING
        || !sameLinkExpiry(deepLinkExpiresAtRef.current, resolvedLink.linkExpiresAt)
        || timestamp(resolvedLink.linkExpiresAt) <= Date.now())) {
        setDeepLinkUrl('');
        deepLinkExpiresAtRef.current = null;
      }
      setPreferences(nextPreferences || {});
      setHistory(Array.isArray(nextHistory) ? nextHistory : []);
      setFeedback(null);
      return nextLink || { status: TELEGRAM_LINK_STATUSES.NOT_CONNECTED };
    } catch (error) {
      if (!mountedRef.current || sequence !== requestSeqRef.current) return;
      setFeedback({ variant: 'danger', text: error.message || 'ไม่สามารถโหลดข้อมูล Telegram ได้ กรุณาลองใหม่' });
    } finally {
      if (mountedRef.current && sequence === requestSeqRef.current) setIsLoading(false);
    }
  }, [authenticated]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!authenticated || !bot?.configured || linkState.status !== TELEGRAM_LINK_STATUSES.PENDING) return undefined;
    const pollLinkStatus = async () => {
      if (linkPollInFlightRef.current) return;
      linkPollInFlightRef.current = true;
      try {
        const nextLink = await telegramApi.getLinkStatus();
        if (!mountedRef.current) return;
        if (deepLinkExpiresAtRef.current && (nextLink?.status !== TELEGRAM_LINK_STATUSES.PENDING
          || !sameLinkExpiry(deepLinkExpiresAtRef.current, nextLink?.linkExpiresAt)
          || timestamp(nextLink?.linkExpiresAt) <= Date.now())) {
          setDeepLinkUrl('');
          deepLinkExpiresAtRef.current = null;
        }
        setLinkState(nextLink || { status: TELEGRAM_LINK_STATUSES.NOT_CONNECTED });
        if (nextLink?.linked || nextLink?.status === TELEGRAM_LINK_STATUSES.CONNECTED) {
          setDeepLinkUrl('');
          deepLinkExpiresAtRef.current = null;
          setFeedback({ variant: 'success', text: 'เชื่อมต่อบัญชี Telegram สำเร็จ พร้อมส่งข้อความทดสอบแล้ว' });
        }
      } catch {
        // Keep polling pending status; transient API failures should not interrupt the link flow.
      } finally {
        linkPollInFlightRef.current = false;
      }
    };
    const timer = window.setInterval(pollLinkStatus, 2500);
    return () => window.clearInterval(timer);
  }, [authenticated, bot?.configured, linkState.status, deepLinkUrl]);

  const handleRegisterBot = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    const submittedToken = botToken;
    setBotToken('');
    if (!submittedToken.trim()) {
      setFeedback({ variant: 'danger', text: 'กรุณากรอก Telegram Bot Token' });
      return;
    }
    setIsSubmitting(true);
    let registrationSucceeded = false;
    try {
      const result = await telegramApi.registerBot(submittedToken, Boolean(bot?.configured));
      registrationSucceeded = true;
      if (!mountedRef.current) return;
      setBot(result);
      const latestLink = await refreshAll();
      if (!latestLink || !mountedRef.current) return;
      if (latestLink?.linked || latestLink?.status === TELEGRAM_LINK_STATUSES.CONNECTED) {
        setFeedback({ variant: 'success', text: bot?.configured ? 'เปลี่ยน Telegram Bot สำเร็จ' : 'เชื่อมต่อ Telegram Bot สำเร็จ' });
      } else {
        setFeedback({ variant: 'info', text: 'เชื่อมต่อ Bot แล้ว กรุณาสร้างลิงก์ Telegram เพื่อกด Start' });
      }
    } catch (error) {
      if (mountedRef.current) setFeedback({ variant: 'danger', text: registrationSucceeded
        ? 'เชื่อมต่อ Bot แล้ว แต่โหลดสถานะไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
        : (error.message || 'ตรวจสอบ Bot Token ไม่สำเร็จ') });
    } finally {
      if (mountedRef.current) setIsSubmitting(false);
    }
  };

  const handleRevokeBot = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await telegramApi.revokeBot();
      if (!mountedRef.current) return;
      setShowRevokeConfirm(false);
      setDeepLinkUrl('');
      deepLinkExpiresAtRef.current = null;
      await refreshAll();
      setFeedback({ variant: 'success', text: 'ยกเลิกการเชื่อมต่อ Bot แล้ว' });
    } catch (error) {
      if (mountedRef.current) setFeedback({ variant: 'danger', text: error.message || 'ยกเลิกการเชื่อมต่อ Bot ไม่สำเร็จ' });
    } finally {
      if (mountedRef.current) setIsSubmitting(false);
    }
  };

  const handleCreateLink = async () => {
    if (isSubmitting || linkCreateInFlightRef.current) return;
    linkCreateInFlightRef.current = true;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      const result = await telegramApi.startLinking();
      if (!mountedRef.current) return;
      const linkUrl = validTelegramDeepLink(result?.deepLinkUrl, bot?.botUsername);
      const expiresAt = timestamp(result?.expiresAt);
      if (!linkUrl || expiresAt === null || expiresAt <= Date.now()) {
        setDeepLinkUrl('');
        deepLinkExpiresAtRef.current = null;
        const latestLink = await refreshAll();
        if (!latestLink || !mountedRef.current) return;
        setFeedback({ variant: 'warning', text: 'ไม่พบลิงก์ Telegram ที่ใช้งานได้ กรุณารอให้ลิงก์เดิมหมดอายุหรือสร้างใหม่อีกครั้ง' });
        return;
      }
      setDeepLinkUrl(linkUrl);
      deepLinkExpiresAtRef.current = result.expiresAt;
      const latestLink = await refreshAll();
      if (!latestLink || !mountedRef.current) return;
      if (latestLink.status !== TELEGRAM_LINK_STATUSES.PENDING
        || !sameLinkExpiry(result.expiresAt, latestLink.linkExpiresAt)
        || timestamp(latestLink.linkExpiresAt) <= Date.now()) {
        setDeepLinkUrl('');
        deepLinkExpiresAtRef.current = null;
        setFeedback({ variant: 'warning', text: 'ไม่พบลิงก์ Telegram ที่ใช้งานได้ กรุณาสร้างลิงก์ใหม่อีกครั้ง' });
        return;
      }
      setFeedback({ variant: 'success', text: 'สร้างลิงก์ใหม่แล้ว เปิด Telegram และกด Start' });
    } catch (error) {
      if (mountedRef.current) setFeedback({ variant: 'danger', text: error.message || 'สร้างลิงก์ไม่สำเร็จ' });
    } finally {
      linkCreateInFlightRef.current = false;
      if (mountedRef.current) setIsSubmitting(false);
    }
  };

  const handleSendTestMessage = async () => {
    if (testMessageInFlightRef.current) return;
    testMessageInFlightRef.current = true;
    setIsSendingTest(true);
    setFeedback(null);
    try {
      await telegramApi.sendTestMessage();
      if (mountedRef.current) setFeedback({ variant: 'success', text: 'ส่งข้อความทดสอบสำเร็จ ตรวจสอบข้อความใน Telegram ของคุณ' });
    } catch (error) {
      if (mountedRef.current) setFeedback({ variant: 'danger', text: error.message || 'ส่งข้อความทดสอบไม่สำเร็จ กรุณาลองใหม่' });
    } finally {
      testMessageInFlightRef.current = false;
      if (mountedRef.current) setIsSendingTest(false);
    }
  };

  const handleTogglePreference = async (eventType, enabled) => {
    if (updatingPref) return;
    setUpdatingPref(eventType);
    try {
      const next = await telegramApi.updatePreferences({ [eventType]: enabled });
      if (mountedRef.current) setPreferences(next);
    } catch (error) {
      if (mountedRef.current) setFeedback({ variant: 'danger', text: error.message || 'บันทึกการตั้งค่าไม่สำเร็จ' });
    } finally {
      if (mountedRef.current) setUpdatingPref(null);
    }
  };

  const badge = LINK_STATUS_BADGE[linkState.status] || LINK_STATUS_BADGE[TELEGRAM_LINK_STATUSES.NOT_CONNECTED];

  if (!authenticated) {
    return (
      <div className="notification-page">
        <PageHeading title="ตั้งค่าการแจ้งเตือน Telegram" description="กรุณาเข้าสู่ระบบเพื่อจัดการ Telegram" />
        <Button as={Link} to="/notifications" variant="outline-primary">กลับศูนย์การแจ้งเตือน</Button>
      </div>
    );
  }

  return (
    <div className="notification-page">
      <PageHeading title="ตั้งค่าการแจ้งเตือน Telegram" description="จัดการ Bot ส่วนตัว การเชื่อมต่อบัญชี และประเภทการแจ้งเตือน" />
      <Button as={Link} to="/notifications" variant="link" className="notification-back-link mb-3">
        <ChevronLeft size={15} /> กลับศูนย์การแจ้งเตือน
      </Button>
      {feedback && <Alert variant={feedback.variant} dismissible onClose={() => setFeedback(null)}>{feedback.text}</Alert>}
      {isLoading && <div className="d-flex align-items-center gap-2 text-muted small mb-3" role="status"><Spinner animation="border" size="sm" /> กำลังโหลดข้อมูล...</div>}

      <Card className="mb-3">
        <Card.Body>
          <div className="d-flex justify-content-between align-items-center mb-2">
            <h5 className="mb-0">การเชื่อมต่อ Telegram Bot</h5>
            <Badge bg={bot?.configured ? 'success' : 'secondary'}>{bot?.configured ? `Bot @${bot.botUsername} เชื่อมต่อแล้ว` : 'ยังไม่ได้เชื่อมต่อ Bot'}</Badge>
          </div>
          {bot?.configured && <p className="text-muted small">Bot ID: {bot.botId} · สถานะ Bot: {bot.status}</p>}
          {bot?.configured && <p className="small mb-2">สถานะบัญชี Telegram: <Badge bg={badge.bg}>{badge.label}</Badge></p>}
          {linkState.status === TELEGRAM_LINK_STATUSES.CONNECTED && <div className="small mb-2"><div>บัญชีที่เชื่อม: <strong>{linkState.telegramUsername ? `@${linkState.telegramUsername}` : 'เชื่อมต่อแล้ว'}</strong></div><div className="text-muted">เชื่อมต่อเมื่อ: {linkState.linkedAt ? formatThaiDateTime(linkState.linkedAt) : '—'}</div></div>}
          <Button className="mb-2" variant="outline-primary" disabled={isLoading || isSendingTest || !bot?.configured || bot?.status !== 'active' || !linkState.linked || linkState.status !== TELEGRAM_LINK_STATUSES.CONNECTED} onClick={handleSendTestMessage}>
            {isSendingTest ? <><Spinner size="sm" className="me-2" />กำลังส่งข้อความทดสอบ…</> : 'ส่งข้อความทดสอบ'}
          </Button>
          {!linkState.linked && linkState.status !== TELEGRAM_LINK_STATUSES.CONNECTED && bot?.configured && <p className="text-muted small mb-2">{linkState.status === TELEGRAM_LINK_STATUSES.PENDING ? 'เปิด Telegram แล้วกด Start หนึ่งครั้ง ระบบจะเชื่อมบัญชีให้อัตโนมัติ' : 'สร้างลิงก์ Telegram แล้วเปิด Bot เพื่อกด Start'}</p>}
          {linkState.status === TELEGRAM_LINK_STATUSES.PENDING && deepLinkUrl && sameLinkExpiry(deepLinkExpiresAtRef.current, linkState.linkExpiresAt) && timestamp(linkState.linkExpiresAt) > Date.now() && <Alert variant="light" className="mb-3"><a href={deepLinkUrl} target="_blank" rel="noopener noreferrer">เปิด Telegram และกด Start</a>{linkState.linkExpiresAt ? <span className="text-muted small"> · ลิงก์หมดอายุ {formatThaiDateTime(linkState.linkExpiresAt)}</span> : null}</Alert>}
          {linkState.status === TELEGRAM_LINK_STATUSES.PENDING && (!deepLinkUrl || !sameLinkExpiry(deepLinkExpiresAtRef.current, linkState.linkExpiresAt) || timestamp(linkState.linkExpiresAt) <= Date.now()) && <Alert variant="warning" className="mb-3">ลิงก์เดิมยังใช้งานได้จนถึง {formatThaiDateTime(linkState.linkExpiresAt)} แต่ไม่สามารถกู้คืน URL หลังโหลดหน้าใหม่ได้ กรุณารอจนหมดอายุแล้วสร้างลิงก์ใหม่</Alert>}
          {bot?.configured && [TELEGRAM_LINK_STATUSES.NOT_CONNECTED, TELEGRAM_LINK_STATUSES.DISCONNECTED, TELEGRAM_LINK_STATUSES.EXPIRED, TELEGRAM_LINK_STATUSES.FAILED].includes(linkState.status) && <Button className="mb-3" disabled={isSubmitting} onClick={handleCreateLink}>{isSubmitting ? <><Spinner size="sm" className="me-2" />กำลังสร้างลิงก์…</> : (linkState.status === TELEGRAM_LINK_STATUSES.EXPIRED ? 'สร้างลิงก์ Telegram ใหม่' : 'สร้างลิงก์ Telegram')}</Button>}
          {linkState.status === TELEGRAM_LINK_STATUSES.PENDING && !deepLinkUrl && <Button className="mb-3" disabled aria-disabled="true">สร้างลิงก์ใหม่ได้หลังลิงก์เดิมหมดอายุ</Button>}
          <Form onSubmit={handleRegisterBot}>
            <Form.Group className="mb-2" controlId="telegram-bot-token">
              <Form.Label>{bot?.configured ? 'Token ใหม่เพื่อเปลี่ยน Bot' : 'Telegram Bot Token'}</Form.Label>
              <Form.Control type="password" autoComplete="off" value={botToken} onChange={(event) => setBotToken(event.target.value)} placeholder="วาง Bot Token เพื่อเชื่อมต่อ" />
            </Form.Group>
            <Button type="submit" disabled={isSubmitting || !botToken.trim()}>{isSubmitting ? 'กำลังตรวจสอบ…' : (bot?.configured ? 'เปลี่ยน Bot' : 'เชื่อมต่อ Bot')}</Button>
          </Form>
          {bot?.configured && !showRevokeConfirm && <Button className="ms-2" variant="outline-danger" disabled={isSubmitting} onClick={() => setShowRevokeConfirm(true)}>ยกเลิกการเชื่อมต่อ Bot</Button>}
          {showRevokeConfirm && <Alert variant="warning" className="mt-3 mb-0"><p>ยืนยันยกเลิก Bot นี้หรือไม่ การแจ้งเตือนจะหยุดส่ง</p><Button size="sm" variant="danger" disabled={isSubmitting} onClick={handleRevokeBot}>ยืนยันยกเลิก Bot</Button>{' '}<Button size="sm" variant="secondary" onClick={() => setShowRevokeConfirm(false)}>ยกเลิก</Button></Alert>}
          <p className="text-muted small mt-2 mb-0">Token จะถูกส่งตรวจสอบกับระบบและไม่ถูกเก็บไว้ในเบราว์เซอร์</p>
        </Card.Body>
      </Card>

      <Card className="mb-3">
        <Card.Body><h5 className="mb-3">ประเภทการแจ้งเตือน</h5>
          {Object.values(TELEGRAM_EVENT_TYPES).map((eventType) => (
            <Form.Check key={eventType} type="switch" id={`telegram-pref-${eventType}`} className="mb-3" disabled={Boolean(updatingPref)} checked={preferences[eventType] !== false} onChange={(event) => handleTogglePreference(eventType, event.target.checked)}
              label={<><span className="fw-semibold">{TELEGRAM_EVENT_LABELS[eventType].title}</span><span className="d-block text-muted small">{TELEGRAM_EVENT_LABELS[eventType].description}</span></>} />
          ))}
        </Card.Body>
      </Card>

      <Card>
        <Card.Body><h5 className="mb-3">ประวัติการส่ง</h5>
          {history.length === 0 ? <p className="text-muted small mb-0">ยังไม่มีประวัติการแจ้งเตือน</p> : (
            <div className="table-responsive"><Table hover className="align-middle mb-0"><thead><tr><th>ประเภท</th><th>วันที่</th><th>สถานะ</th><th>รายละเอียด</th></tr></thead><tbody>
              {history.map((item) => {const status = DELIVERY_STATUS_BADGE[item.status] || { bg: 'secondary', label: item.status };return (
                <tr key={item.id}><td>{TELEGRAM_EVENT_LABELS[item.eventType]?.title || item.eventType}</td><td className="small">{item.createdAt ? formatThaiDateTime(item.createdAt) : '—'}</td><td><Badge bg={status.bg}>{status.label}</Badge></td><td className="small">{item.errorMessage || item.errorCode || '—'}</td></tr>
              );})}
            </tbody></Table></div>
          )}
        </Card.Body>
      </Card>
    </div>
  );
}
