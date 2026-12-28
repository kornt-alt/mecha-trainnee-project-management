// Pure notification event contracts and recipient resolution rules for Telegram delivery.

export const TELEGRAM_EVENT_TYPES = {
  TASK_ASSIGNED: 'TASK_ASSIGNED',
  TASK_SUBMITTED_FOR_REVIEW: 'TASK_SUBMITTED_FOR_REVIEW',
  TASK_APPROVED: 'TASK_APPROVED',
  TASK_REVISION_REQUESTED: 'TASK_REVISION_REQUESTED',
  TASK_REASSIGNED: 'TASK_REASSIGNED',
};

export const TELEGRAM_EVENT_LABELS = {
  [TELEGRAM_EVENT_TYPES.TASK_ASSIGNED]: {
    title: 'มอบหมายงานใหม่',
    description: 'แจ้งเตือนเมื่อมีการสร้างและมอบหมายงานใหม่ให้คุณ',
  },
  [TELEGRAM_EVENT_TYPES.TASK_SUBMITTED_FOR_REVIEW]: {
    title: 'ส่งงานเพื่อรอตรวจ',
    description: 'แจ้งเตือนเมื่อมีงานถูกส่งเข้ามาในสถานะรอตรวจที่คุณเป็นผู้ตรวจ',
  },
  [TELEGRAM_EVENT_TYPES.TASK_APPROVED]: {
    title: 'อนุมัติงาน',
    description: 'แจ้งเตือนเมื่องานของคุณผ่านการตรวจและอนุมัติแล้ว',
  },
  [TELEGRAM_EVENT_TYPES.TASK_REVISION_REQUESTED]: {
    title: 'ส่งกลับแก้ไข',
    description: 'แจ้งเตือนเมื่องานของคุณถูกส่งกลับให้แก้ไข',
  },
  [TELEGRAM_EVENT_TYPES.TASK_REASSIGNED]: {
    title: 'เปลี่ยนผู้รับผิดชอบงาน',
    description: 'แจ้งเตือนเมื่อมีการเปลี่ยนผู้รับผิดชอบงานที่เกี่ยวข้องกับคุณ',
  },
};

export const DEFAULT_TELEGRAM_PREFERENCES = {
  [TELEGRAM_EVENT_TYPES.TASK_ASSIGNED]: true,
  [TELEGRAM_EVENT_TYPES.TASK_SUBMITTED_FOR_REVIEW]: true,
  [TELEGRAM_EVENT_TYPES.TASK_APPROVED]: true,
  [TELEGRAM_EVENT_TYPES.TASK_REVISION_REQUESTED]: true,
  [TELEGRAM_EVENT_TYPES.TASK_REASSIGNED]: true,
};

export const TELEGRAM_LINK_STATUSES = {
  NOT_CONNECTED: 'not_connected',
  PENDING: 'pending',
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
  EXPIRED: 'expired',
  FAILED: 'failed',
};

export const TELEGRAM_DELIVERY_STATUSES = {
  EVENT_CREATED: 'event_created',
  ATTEMPTED: 'attempted',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  RETRIED: 'retried',
};

/**
 * Resolves deduplicated, active recipients for a workflow event.
 * Uses only workflow fields (assigneeId, reviewerId, previousAssigneeId, newAssigneeId)
 * and never uses actorId as an authorization identity.
 */
export function resolveTelegramRecipients(event, { employees = [], actorId = null } = {}) {
  if (!event || !event.type || !Object.values(TELEGRAM_EVENT_TYPES).includes(event.type)) {
    return [];
  }

  const candidateIds = [];
  let excludeActor = true;

  switch (event.type) {
    case TELEGRAM_EVENT_TYPES.TASK_ASSIGNED:
      if (event.assigneeId) candidateIds.push(event.assigneeId);
      break;
    case TELEGRAM_EVENT_TYPES.TASK_SUBMITTED_FOR_REVIEW:
      if (event.reviewerId) candidateIds.push(event.reviewerId);
      break;
    case TELEGRAM_EVENT_TYPES.TASK_APPROVED:
      if (event.assigneeId) candidateIds.push(event.assigneeId);
      break;
    case TELEGRAM_EVENT_TYPES.TASK_REVISION_REQUESTED:
      if (event.assigneeId) candidateIds.push(event.assigneeId);
      break;
    case TELEGRAM_EVENT_TYPES.TASK_REASSIGNED:
      excludeActor = false;
      if (event.previousAssigneeId) candidateIds.push(event.previousAssigneeId);
      if (event.newAssigneeId) candidateIds.push(event.newAssigneeId);
      break;
    default:
      return [];
  }

  const employeeMap = new Map(
    (employees || []).map((emp) => [String(emp.id), emp]),
  );

  const seen = new Set();
  const recipients = [];

  for (const rawId of candidateIds) {
    const id = String(rawId);
    if (!id || seen.has(id)) continue;
    if (excludeActor && actorId != null && id === String(actorId)) continue;

    const employee = employeeMap.get(id);
    if (!employee || employee.isActive === false) continue;

    seen.add(id);
    recipients.push({
      employeeId: id,
      name: employee.name || id,
      role: employee.role || 'USER',
    });
  }

  return recipients;
}
