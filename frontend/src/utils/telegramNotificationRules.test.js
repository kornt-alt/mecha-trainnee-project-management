// Unit tests for Telegram recipient resolution rules.
import {
  resolveTelegramRecipients,
  TELEGRAM_EVENT_TYPES,
} from './telegramNotificationRules';

const employees = [
  { id: 'emp-1', name: 'Alice', role: 'USER', isActive: true },
  { id: 'emp-2', name: 'Bob', role: 'USER', isActive: true },
  { id: 'emp-3', name: 'Charlie', role: 'ADMIN', isActive: false },
];

test('resolves assignee for TASK_ASSIGNED and excludes actor', () => {
  const res = resolveTelegramRecipients(
    { type: TELEGRAM_EVENT_TYPES.TASK_ASSIGNED, assigneeId: 'emp-1' },
    { employees, actorId: 'emp-2' },
  );
  expect(res).toEqual([{ employeeId: 'emp-1', name: 'Alice', role: 'USER' }]);

  const selfAssigned = resolveTelegramRecipients(
    { type: TELEGRAM_EVENT_TYPES.TASK_ASSIGNED, assigneeId: 'emp-1' },
    { employees, actorId: 'emp-1' },
  );
  expect(selfAssigned).toEqual([]);
});

test('resolves reviewer for TASK_SUBMITTED_FOR_REVIEW', () => {
  const res = resolveTelegramRecipients(
    { type: TELEGRAM_EVENT_TYPES.TASK_SUBMITTED_FOR_REVIEW, reviewerId: 'emp-2' },
    { employees, actorId: 'emp-1' },
  );
  expect(res).toEqual([{ employeeId: 'emp-2', name: 'Bob', role: 'USER' }]);
});

test('resolves assignee for TASK_APPROVED and TASK_REVISION_REQUESTED', () => {
  const approved = resolveTelegramRecipients(
    { type: TELEGRAM_EVENT_TYPES.TASK_APPROVED, assigneeId: 'emp-1' },
    { employees, actorId: 'emp-2' },
  );
  const revision = resolveTelegramRecipients(
    { type: TELEGRAM_EVENT_TYPES.TASK_REVISION_REQUESTED, assigneeId: 'emp-1' },
    { employees, actorId: 'emp-2' },
  );
  expect(approved.map((r) => r.employeeId)).toEqual(['emp-1']);
  expect(revision.map((r) => r.employeeId)).toEqual(['emp-1']);
});

test('resolves and deduplicates previous and new assignee for TASK_REASSIGNED', () => {
  const res = resolveTelegramRecipients(
    { type: TELEGRAM_EVENT_TYPES.TASK_REASSIGNED, previousAssigneeId: 'emp-1', newAssigneeId: 'emp-2' },
    { employees, actorId: 'emp-1' },
  );
  expect(res.map((r) => r.employeeId)).toEqual(['emp-1', 'emp-2']);

  const deduped = resolveTelegramRecipients(
    { type: TELEGRAM_EVENT_TYPES.TASK_REASSIGNED, previousAssigneeId: 'emp-1', newAssigneeId: 'emp-1' },
    { employees, actorId: 'emp-2' },
  );
  expect(deduped.map((r) => r.employeeId)).toEqual(['emp-1']);
});

test('excludes missing, inactive, and invalid workflow events', () => {
  expect(resolveTelegramRecipients(
    { type: TELEGRAM_EVENT_TYPES.TASK_ASSIGNED, assigneeId: 'emp-3' },
    { employees, actorId: 'emp-1' },
  )).toEqual([]);

  expect(resolveTelegramRecipients(
    { type: TELEGRAM_EVENT_TYPES.TASK_ASSIGNED, assigneeId: 'missing-emp' },
    { employees, actorId: 'emp-1' },
  )).toEqual([]);

  expect(resolveTelegramRecipients(
    { type: 'UNKNOWN_EVENT', assigneeId: 'emp-1' },
    { employees, actorId: 'emp-2' },
  )).toEqual([]);
});
