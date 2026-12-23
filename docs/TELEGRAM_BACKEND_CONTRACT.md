# Telegram Notification System — Future Backend Integration Contract

This document defines the contracts implemented by the Phase 1 Frontend Mock Telegram Notification system and explains how the future Backend (Express + MariaDB) will replace the Mock providers without rewriting UI components.

## 1. Provider Interfaces & Method Signatures

### `TelegramLinkingProvider` (`frontend/src/services/telegram/mockTelegramLinkingProvider.js`)
- `getLinkStatus(employeeId)` → `LinkStatus`
- `startLinking(employeeId)` → `LinkStatus` (`status: 'pending'`, `deepLinkUrl`, `expiresAt`)
- `completeMockLinking(employeeId, options)` → *Mock-only; replaced by Telegram Bot `/start` webhook on Backend*
- `disconnect(employeeId)` → `LinkStatus` (`status: 'disconnected'`)

### `TelegramPreferencesProvider` (`frontend/src/services/telegram/mockTelegramPreferencesProvider.js`)
- `getPreferences(employeeId)` → `Record<TelegramEventType, boolean>`
- `updatePreference(employeeId, eventType, enabled)` → `Record<TelegramEventType, boolean>`
- `resetPreferences(employeeId)` → `Record<TelegramEventType, boolean>`

### `TelegramDeliveryAdapter` (`frontend/src/services/telegram/mockTelegramDeliveryAdapter.js`)
- `deliver({ event, recipient, linkStatus, preferences })` → `{ status, delivery?, reason? }`
- `retryDelivery(employeeId, deliveryId)` → `{ status, delivery? }`
- `getDeliveryHistory(employeeId)` → `DeliveryRecord[]`

## 2. Data Contracts

### Event Payload
```json
{
  "eventId": "string (unique, stable across retries)",
  "type": "TASK_ASSIGNED | TASK_SUBMITTED_FOR_REVIEW | TASK_APPROVED | TASK_REVISION_REQUESTED | TASK_REASSIGNED",
  "projectId": "string | number",
  "taskId": "string | number",
  "taskTitle": "string",
  "assigneeId": "string?",
  "reviewerId": "string?",
  "previousAssigneeId": "string?",
  "newAssigneeId": "string?"
}
```

### Status & Error Conventions
- Link statuses: `not_connected | pending | connected | disconnected | expired | failed`
- Delivery statuses: `event_created | attempted | succeeded | failed | retried`
- Action return statuses: `success | unchanged | skipped | failed | not_found | forbidden | error`

## 3. Security, Identity & Idempotency Expectations

- **Authentication**: Backend must derive `employeeId` (`userid`) from the verified JWT + DB `users.is_active` check (`backend/middleware/auth.js`), never from frontend-supplied `actorId`.
- **Recipient Authority**: Backend must resolve recipients server-side from persisted task/project records.
- **Idempotency**: Backend `telegram_deliveries` table enforces a unique key on `(event_id, recipient_userid)` across all delivery states, preventing duplicate event-recipient rows regardless of status.

## 4. Migration Map

- **Files to replace/update in Backend phase**:
  - `frontend/src/services/telegram/mockTelegramLinkingProvider.js` → HTTP client calling `/api/telegram/link*`
  - `frontend/src/services/telegram/mockTelegramPreferencesProvider.js` → HTTP client calling `/api/telegram/preferences`
  - `frontend/src/services/telegram/mockTelegramDeliveryAdapter.js` → HTTP client calling `/api/telegram/deliveries*`
  - Remove `dispatchTelegramWorkflowEvent` calls from `MockDataContext.js` once Backend persists task mutations.
- **UI files that remain unchanged**:
  - `frontend/src/components/notifications/TelegramNotificationSettings.js` (except removing/hiding Developer Mock Controls)
  - `frontend/src/components/Header.js`, `NotificationCenter.js`, `NotificationDetail.js`
