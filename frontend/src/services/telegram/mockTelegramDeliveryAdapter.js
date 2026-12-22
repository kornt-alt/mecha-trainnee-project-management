// Mock Telegram delivery adapter with idempotency, failure simulation, and retry history.
import { TELEGRAM_DELIVERY_STATUSES, TELEGRAM_LINK_STATUSES } from '../../utils/telegramNotificationRules';
import { readEmployeeScopedStore, writeEmployeeScopedStore } from './mockTelegramStorage';

const HISTORY_PREFIX = 'mecha_mock_telegram_history_v1';
const MAX_HISTORY = 100;

function readHistory(employeeId) {
  const stored = readEmployeeScopedStore(HISTORY_PREFIX, employeeId, null);
  return Array.isArray(stored) ? stored : [];
}

function writeHistory(employeeId, items) {
  return writeEmployeeScopedStore(HISTORY_PREFIX, employeeId, items.slice(0, MAX_HISTORY));
}

export function getDeliveryHistory(employeeId) {
  if (!employeeId) return [];
  return readHistory(employeeId);
}

export function deliver({ event, recipient, linkStatus, preferences, simulateFailure = false, now = Date.now() }) {
  if (!event?.eventId || !recipient?.employeeId) {
    return { status: 'error', reason: 'invalid_delivery_request' };
  }

  const recipientId = String(recipient.employeeId);
  const history = readHistory(recipientId);

  const alreadySucceeded = history.find(
    (entry) => entry.eventId === event.eventId && entry.recipientId === recipientId && entry.status === TELEGRAM_DELIVERY_STATUSES.SUCCEEDED,
  );
  if (alreadySucceeded) {
    return { status: 'unchanged', reason: 'duplicate_prevented', delivery: alreadySucceeded };
  }

  if (preferences && preferences[event.type] === false) {
    return { status: 'skipped', reason: 'preference_disabled' };
  }

  const isConnected = linkStatus?.status === TELEGRAM_LINK_STATUSES.CONNECTED;
  const timestamp = new Date(now).toISOString();
  const deliveryId = `tgdel_${event.eventId}_${recipientId}`;

  let status = TELEGRAM_DELIVERY_STATUSES.SUCCEEDED;
  let failureReason = null;

  if (!isConnected) {
    status = TELEGRAM_DELIVERY_STATUSES.FAILED;
    failureReason = 'ยังไม่ได้เชื่อมต่อบัญชี Telegram (MOCK)';
  } else if (simulateFailure) {
    status = TELEGRAM_DELIVERY_STATUSES.FAILED;
    failureReason = 'จำลองการส่งข้อความ Telegram ไม่สำเร็จ (MOCK)';
  }

  const record = {
    deliveryId,
    eventId: event.eventId,
    eventType: event.type,
    taskTitle: event.taskTitle || '',
    projectId: event.projectId ?? null,
    taskId: event.taskId ?? null,
    recipientId,
    recipientName: recipient.name || recipientId,
    mockChatId: isConnected ? linkStatus.mockChatId : null,
    status,
    failureReason,
    attempts: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    isMock: true,
  };

  const next = [record, ...history.filter((entry) => entry.deliveryId !== deliveryId)];
  writeHistory(recipientId, next);
  return { status: status === TELEGRAM_DELIVERY_STATUSES.SUCCEEDED ? 'success' : 'failed', delivery: record };
}

export function retryDelivery(employeeId, deliveryId, { linkStatus, simulateFailure = false, now = Date.now() } = {}) {
  if (!employeeId || !deliveryId) return { status: 'not_found' };
  const recipientId = String(employeeId);
  const history = readHistory(recipientId);
  const index = history.findIndex((entry) => entry.deliveryId === deliveryId);
  if (index === -1) return { status: 'not_found' };

  const current = history[index];
  if (current.status === TELEGRAM_DELIVERY_STATUSES.SUCCEEDED) {
    return { status: 'unchanged', reason: 'already_succeeded', delivery: current };
  }

  const isConnected = linkStatus?.status === TELEGRAM_LINK_STATUSES.CONNECTED;
  const timestamp = new Date(now).toISOString();
  let nextStatus = TELEGRAM_DELIVERY_STATUSES.SUCCEEDED;
  let failureReason = null;

  if (!isConnected) {
    nextStatus = TELEGRAM_DELIVERY_STATUSES.FAILED;
    failureReason = 'ยังไม่ได้เชื่อมต่อบัญชี Telegram (MOCK)';
  } else if (simulateFailure) {
    nextStatus = TELEGRAM_DELIVERY_STATUSES.FAILED;
    failureReason = 'จำลองการส่งซ้ำไม่สำเร็จ (MOCK)';
  }

  const updated = {
    ...current,
    status: nextStatus,
    failureReason,
    attempts: (current.attempts || 1) + 1,
    lastRetriedAt: timestamp,
    updatedAt: timestamp,
  };

  const next = [...history];
  next[index] = updated;
  writeHistory(recipientId, next);
  return { status: nextStatus === TELEGRAM_DELIVERY_STATUSES.SUCCEEDED ? 'success' : 'failed', delivery: updated };
}
