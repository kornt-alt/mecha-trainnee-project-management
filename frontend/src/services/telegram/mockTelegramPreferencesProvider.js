// Mock per-employee Telegram notification preferences provider.
import { DEFAULT_TELEGRAM_PREFERENCES, TELEGRAM_EVENT_TYPES } from '../../utils/telegramNotificationRules';
import { readEmployeeScopedStore, writeEmployeeScopedStore } from './mockTelegramStorage';

const PREFS_PREFIX = 'mecha_mock_telegram_prefs_v1';
const VALID_KEYS = new Set(Object.values(TELEGRAM_EVENT_TYPES));

export function getPreferences(employeeId) {
  if (!employeeId) return { ...DEFAULT_TELEGRAM_PREFERENCES };
  const stored = readEmployeeScopedStore(PREFS_PREFIX, employeeId, null);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    return { ...DEFAULT_TELEGRAM_PREFERENCES };
  }
  const merged = { ...DEFAULT_TELEGRAM_PREFERENCES };
  for (const key of VALID_KEYS) {
    if (typeof stored[key] === 'boolean') merged[key] = stored[key];
  }
  return merged;
}

export function updatePreference(employeeId, eventType, enabled) {
  if (!employeeId || !VALID_KEYS.has(eventType) || typeof enabled !== 'boolean') {
    return getPreferences(employeeId);
  }
  const next = { ...getPreferences(employeeId), [eventType]: enabled };
  writeEmployeeScopedStore(PREFS_PREFIX, employeeId, next);
  return next;
}

export function resetPreferences(employeeId) {
  const next = { ...DEFAULT_TELEGRAM_PREFERENCES };
  if (employeeId) writeEmployeeScopedStore(PREFS_PREFIX, employeeId, next);
  return next;
}
