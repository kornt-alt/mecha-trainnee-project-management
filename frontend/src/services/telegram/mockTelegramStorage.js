// Safe per-employee localStorage wrapper for Mock Telegram state (no real credentials).

export function readEmployeeScopedStore(prefix, employeeId, fallback) {
  if (!employeeId) return fallback;
  try {
    const raw = window.localStorage.getItem(`${prefix}:${String(employeeId)}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function writeEmployeeScopedStore(prefix, employeeId, value) {
  if (!employeeId) return false;
  try {
    window.localStorage.setItem(`${prefix}:${String(employeeId)}`, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
