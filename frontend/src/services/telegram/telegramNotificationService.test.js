// Tests for Mock Telegram linking, preferences, delivery, idempotency, and isolation.
import {
  TELEGRAM_DELIVERY_STATUSES,
  TELEGRAM_EVENT_TYPES,
  TELEGRAM_LINK_STATUSES,
} from '../../utils/telegramNotificationRules';
import {
  deliveryAdapter,
  dispatchTelegramWorkflowEvent,
  linkingProvider,
  preferencesProvider,
} from './telegramNotificationService';

beforeEach(() => {
  window.localStorage.clear();
});

test('handles mock account linking, expiration, failure, and disconnect per employee', () => {
  const now = 1_700_000_000_000;
  expect(linkingProvider.getLinkStatus('emp-1', now).status).toBe(TELEGRAM_LINK_STATUSES.NOT_CONNECTED);

  const pending = linkingProvider.startLinking('emp-1', now);
  expect(pending.status).toBe(TELEGRAM_LINK_STATUSES.PENDING);
  expect(pending.deepLinkUrl).toContain('https://t.me/mecha_mock_bot?start=MOCK_');

  const expired = linkingProvider.getLinkStatus('emp-1', now + 11 * 60 * 1000);
  expect(expired.status).toBe(TELEGRAM_LINK_STATUSES.EXPIRED);

  linkingProvider.startLinking('emp-1', now);
  const failed = linkingProvider.completeMockLinking('emp-1', { simulateFailure: true, now });
  expect(failed.status).toBe(TELEGRAM_LINK_STATUSES.FAILED);

  linkingProvider.startLinking('emp-1', now);
  const connected = linkingProvider.completeMockLinking('emp-1', { now });
  expect(connected.status).toBe(TELEGRAM_LINK_STATUSES.CONNECTED);
  expect(connected.mockChatId).toBe('MOCK-TG-emp-1');
  expect(linkingProvider.getLinkStatus('emp-2', now).status).toBe(TELEGRAM_LINK_STATUSES.NOT_CONNECTED);

  const disconnected = linkingProvider.disconnect('emp-1');
  expect(disconnected.status).toBe(TELEGRAM_LINK_STATUSES.DISCONNECTED);
});

test('isolates preferences per employee and handles malformed stored data', () => {
  window.localStorage.setItem('mecha_mock_telegram_prefs_v1:emp-1', '{bad-json');
  expect(preferencesProvider.getPreferences('emp-1')[TELEGRAM_EVENT_TYPES.TASK_ASSIGNED]).toBe(true);

  preferencesProvider.updatePreference('emp-1', TELEGRAM_EVENT_TYPES.TASK_ASSIGNED, false);
  expect(preferencesProvider.getPreferences('emp-1')[TELEGRAM_EVENT_TYPES.TASK_ASSIGNED]).toBe(false);
  expect(preferencesProvider.getPreferences('emp-2')[TELEGRAM_EVENT_TYPES.TASK_ASSIGNED]).toBe(true);
});

test('delivers, prevents duplicate successes, and retries failed deliveries', () => {
  const employees = [{ id: 'emp-1', name: 'Alice', isActive: true }];
  linkingProvider.startLinking('emp-1');
  linkingProvider.completeMockLinking('emp-1');

  const event = {
    eventId: 'evt-100',
    type: TELEGRAM_EVENT_TYPES.TASK_ASSIGNED,
    taskTitle: 'Test Task',
    assigneeId: 'emp-1',
  };

  const failRes = dispatchTelegramWorkflowEvent(event, { employees, actorId: 'emp-2', simulateFailure: true });
  expect(failRes[0].status).toBe('failed');
  expect(failRes[0].delivery.status).toBe(TELEGRAM_DELIVERY_STATUSES.FAILED);

  const retryRes = deliveryAdapter.retryDelivery('emp-1', failRes[0].delivery.deliveryId, {
    linkStatus: linkingProvider.getLinkStatus('emp-1'),
  });
  expect(retryRes.status).toBe('success');
  expect(retryRes.delivery.attempts).toBe(2);

  const dupRes = dispatchTelegramWorkflowEvent(event, { employees, actorId: 'emp-2' });
  expect(dupRes[0].status).toBe('unchanged');
  expect(dupRes[0].reason).toBe('duplicate_prevented');
  expect(deliveryAdapter.getDeliveryHistory('emp-1')).toHaveLength(1);
});

test('skips delivery when employee disabled the event preference', () => {
  const employees = [{ id: 'emp-1', name: 'Alice', isActive: true }];
  linkingProvider.startLinking('emp-1');
  linkingProvider.completeMockLinking('emp-1');
  preferencesProvider.updatePreference('emp-1', TELEGRAM_EVENT_TYPES.TASK_APPROVED, false);

  const res = dispatchTelegramWorkflowEvent({
    eventId: 'evt-200',
    type: TELEGRAM_EVENT_TYPES.TASK_APPROVED,
    taskTitle: 'Approved Task',
    assigneeId: 'emp-1',
  }, { employees, actorId: 'emp-2' });

  expect(res[0]).toEqual({ status: 'skipped', reason: 'preference_disabled' });
});
