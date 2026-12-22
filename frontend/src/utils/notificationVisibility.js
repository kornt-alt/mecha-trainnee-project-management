// Applies conservative recipient and role rules before system notices enter an inbox.

const CATEGORY_ROLES = {
  'ความปลอดภัย': ['ADMIN'],
  security: ['ADMIN'],
  'บันทึกระบบ': ['ADMIN'],
  audit: ['ADMIN'],
  'การส่งออกข้อมูล': ['ADMIN'],
  export: ['ADMIN'],
};

export function hasUniqueNotificationIds(records, source) {
  const seen = new Set();
  records.forEach((record) => {
    if (record.id === undefined || record.id === null || String(record.id).trim() === '') {
      throw new Error(`Invalid ${source} notification ID: ${String(record.id)}`);
    }
    const id = String(record.id);
    if (seen.has(id)) throw new Error(`Duplicate ${source} notification ID: ${id}`);
    seen.add(id);
  });
  return true;
}

export function canViewSystemNotification(record, { userId, role, active = true } = {}) {
  if (!record || userId === undefined || userId === null || !role || !active) return false;

  const requiredRoles = CATEGORY_ROLES[record.category];
  if (!record.visibility) return false;
  if (requiredRoles && !requiredRoles.includes(String(role))) return false;

  const visibility = record.visibility;
  if (visibility !== undefined) {
    if (!visibility || typeof visibility !== 'object' || Array.isArray(visibility)) return false;
    const hasUsers = Array.isArray(visibility.userIds) && visibility.userIds.length > 0;
    const hasRoles = Array.isArray(visibility.roles) && visibility.roles.length > 0;
    if (!hasUsers && !hasRoles) return false;
    if (hasUsers && !visibility.userIds.map(String).includes(String(userId))) return false;
    if (hasRoles && !visibility.roles.map(String).includes(String(role))) return false;
  }

  return true;
}

export function getVisibleSystemNotifications(records = [], viewer = {}) {
  hasUniqueNotificationIds(records, 'system');
  return records.filter((record) => canViewSystemNotification(record, viewer));
}
