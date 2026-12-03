// Classifies and orders the tasks shown in the Project Workspace attention panel.
import { daysBetween, shortThaiDate } from '../../utils/projectTrackingUtils';

export const ATTENTION_ORDER = ['ติดปัญหา', 'เลยกำหนด', 'รอตรวจ', 'ใกล้ครบกำหนด'];
const NEAR_DUE_DAYS = 7;

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function buildAttention(tasks, currentDay, employeeById = () => undefined) {
  return tasks.reduce((items, task) => {
    if (task.status === 'completed') return items;
    const daysUntilDue = isCalendarDate(task.dueDate) ? daysBetween(currentDay, task.dueDate) : null;

    let kind = '';
    let detail = '';
    if (task.blocked && task.status !== 'pending_review') {
      kind = 'ติดปัญหา';
      detail = task.blocked.reason || `แจ้งโดย ${employeeById(task.blocked.by)?.name || 'สมาชิก'}`;
    } else if (daysUntilDue !== null && daysUntilDue < 0) {
      kind = 'เลยกำหนด';
      detail = `เลยกำหนด ${Math.abs(daysUntilDue)} วัน · ครบ ${shortThaiDate(task.dueDate)}`;
    } else if (task.status === 'pending_review') {
      kind = 'รอตรวจ';
      detail = daysUntilDue !== null
        ? `รอ ${employeeById(task.reviewerId)?.name || 'ผู้ตรวจ'} ตรวจ · ครบ ${shortThaiDate(task.dueDate)}`
        : 'รอการตรวจสอบ';
    } else if (daysUntilDue !== null && daysUntilDue <= NEAR_DUE_DAYS) {
      kind = 'ใกล้ครบกำหนด';
      detail = daysUntilDue === 0 ? 'ครบกำหนดวันนี้' : `ครบกำหนดใน ${daysUntilDue} วัน · ${shortThaiDate(task.dueDate)}`;
    }

    if (kind) items.push({ task, kind, detail, daysUntilDue });
    return items;
  }, []).sort((left, right) => {
    const priority = ATTENTION_ORDER.indexOf(left.kind) - ATTENTION_ORDER.indexOf(right.kind);
    return priority || (left.kind === 'ใกล้ครบกำหนด' ? left.daysUntilDue - right.daysUntilDue : 0);
  });
}
