// Mock Telegram account-linking provider scoped per authenticated employee.
import { TELEGRAM_LINK_STATUSES } from '../../utils/telegramNotificationRules';
import { readEmployeeScopedStore, writeEmployeeScopedStore } from './mockTelegramStorage';

const LINK_PREFIX = 'mecha_mock_telegram_link_v1';
const LINK_TTL_MS = 10 * 60 * 1000;

const defaultLinkState = (employeeId) => ({
  employeeId: employeeId ? String(employeeId) : null,
  status: TELEGRAM_LINK_STATUSES.NOT_CONNECTED,
  mockChatId: null,
  mockUsername: null,
  deepLinkUrl: null,
  expiresAt: null,
  linkedAt: null,
  failureReason: null,
  isMock: true,
});

export function getLinkStatus(employeeId, now = Date.now()) {
  if (!employeeId) return defaultLinkState(null);
  const stored = readEmployeeScopedStore(LINK_PREFIX, employeeId, null);
  if (!stored || typeof stored.status !== 'string') return defaultLinkState(employeeId);

  if (
    stored.status === TELEGRAM_LINK_STATUSES.PENDING
    && stored.expiresAt
    && Date.parse(stored.expiresAt) <= now
  ) {
    const expired = {
      ...stored,
      status: TELEGRAM_LINK_STATUSES.EXPIRED,
      failureReason: 'ลิงก์เชื่อมต่อหมดอายุแล้ว (MOCK)',
    };
    writeEmployeeScopedStore(LINK_PREFIX, employeeId, expired);
    return expired;
  }
  return { ...defaultLinkState(employeeId), ...stored, employeeId: String(employeeId), isMock: true };
}

export function startLinking(employeeId, now = Date.now()) {
  if (!employeeId) return defaultLinkState(null);
  const id = String(employeeId);
  const token = `MOCK_${id}_${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  const next = {
    ...defaultLinkState(id),
    status: TELEGRAM_LINK_STATUSES.PENDING,
    deepLinkUrl: `https://t.me/mecha_mock_bot?start=${token}`,
    expiresAt: new Date(now + LINK_TTL_MS).toISOString(),
  };
  writeEmployeeScopedStore(LINK_PREFIX, id, next);
  return next;
}

export function completeMockLinking(employeeId, { simulateFailure = false, now = Date.now() } = {}) {
  if (!employeeId) return defaultLinkState(null);
  const current = getLinkStatus(employeeId, now);
  if (current.status === TELEGRAM_LINK_STATUSES.EXPIRED) return current;

  if (simulateFailure) {
    const failed = {
      ...defaultLinkState(employeeId),
      status: TELEGRAM_LINK_STATUSES.FAILED,
      failureReason: 'จำลองการเชื่อมต่อ Telegram ไม่สำเร็จ (MOCK)',
    };
    writeEmployeeScopedStore(LINK_PREFIX, employeeId, failed);
    return failed;
  }

  const id = String(employeeId);
  const connected = {
    ...defaultLinkState(id),
    status: TELEGRAM_LINK_STATUSES.CONNECTED,
    mockChatId: `MOCK-TG-${id}`,
    mockUsername: `@mock_${id.toLowerCase()}`,
    linkedAt: new Date(now).toISOString(),
  };
  writeEmployeeScopedStore(LINK_PREFIX, id, connected);
  return connected;
}

export function disconnect(employeeId) {
  if (!employeeId) return defaultLinkState(null);
  const next = {
    ...defaultLinkState(employeeId),
    status: TELEGRAM_LINK_STATUSES.DISCONNECTED,
  };
  writeEmployeeScopedStore(LINK_PREFIX, employeeId, next);
  return next;
}
