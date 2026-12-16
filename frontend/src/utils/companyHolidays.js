// Stores company holiday dates separately from task and project mock records.
export const COMPANY_HOLIDAYS_KEY = 'mecha.company-holidays.v1';
const EVENT = 'mecha-company-holidays-change';

export function isDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function readCompanyHolidays() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(COMPANY_HOLIDAYS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string' && isDateKey(item.date) && typeof item.name === 'string' && item.name.trim());
  } catch {
    return [];
  }
}

function save(holidays) {
  try {
    window.localStorage.setItem(COMPANY_HOLIDAYS_KEY, JSON.stringify(holidays));
    window.dispatchEvent(new Event(EVENT));
    return true;
  } catch {
    return false;
  }
}

export function addCompanyHoliday({ date, name, description = '' }) {
  if (!isDateKey(date) || !String(name || '').trim()) return null;
  const holiday = { id: `holiday-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, date, name: String(name).trim(), description: String(description).trim() };
  return save([...readCompanyHolidays(), holiday]) ? holiday : null;
}

export function updateCompanyHoliday(id, patch) {
  if (!isDateKey(patch?.date) || !String(patch?.name || '').trim()) return false;
  const holidays = readCompanyHolidays();
  if (!holidays.some((item) => item.id === id)) return false;
  return save(holidays.map((item) => item.id === id ? { ...item, date: patch.date, name: String(patch.name).trim(), description: String(patch.description || '').trim() } : item));
}

export function deleteCompanyHoliday(id) {
  const holidays = readCompanyHolidays();
  if (!holidays.some((item) => item.id === id)) return false;
  return save(holidays.filter((item) => item.id !== id));
}

export function subscribeCompanyHolidays(callback) {
  window.addEventListener(EVENT, callback);
  window.addEventListener('storage', callback);
  return () => { window.removeEventListener(EVENT, callback); window.removeEventListener('storage', callback); };
}
