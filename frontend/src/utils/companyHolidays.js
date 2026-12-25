// Stores shared company holiday colors and reusable presets in browser storage.
export const COMPANY_HOLIDAYS_KEY = 'mecha.company-holidays.v1';
export const COMPANY_HOLIDAY_PRESETS_KEY = 'mecha.company-holiday-presets.v1';
export const COMPANY_HOLIDAY_RECENT_COLORS_KEY = 'mecha.company-holiday-recent-colors.v1';
const EVENT = 'mecha-company-holidays-change';
const DEFAULT_COLOR = '#f08070';
export function isDateKey(value) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false; const date = new Date(`${value}T00:00:00Z`); return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value; }
export function isColor(value) { return /^#[\da-f]{6}$/i.test(String(value || '')); }
export function resolveCompanyHolidayColor(value) { return isColor(value) ? value.toUpperCase() : '#E8F5E9'; }
export function companyHolidayColorPresentation(value) {
  const valid = isColor(value);
  const source = resolveCompanyHolidayColor(value);
  const rgb = source.slice(1).match(/../g).map((part) => parseInt(part, 16));
  const blend = (white) => `#${rgb.map((channel) => Math.round(channel + (255 - channel) * white).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  const background = valid ? blend(0.7) : source;
  const textRgb = background.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255).map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * textRgb[0] + 0.7152 * textRgb[1] + 0.0722 * textRgb[2];
  return { background, accent: blend(0.35), text: luminance > 0.179 ? '#000000' : '#FFFFFF' };
}
export function companyHolidayTextColor(value) { return companyHolidayColorPresentation(value).text; }
function notify() { window.dispatchEvent(new Event(EVENT)); }
function persist(key, value) { try { window.localStorage.setItem(key, JSON.stringify(value)); notify(); return true; } catch { return false; } }

export function readRecentHolidayColors() { try { const parsed = JSON.parse(window.localStorage.getItem(COMPANY_HOLIDAY_RECENT_COLORS_KEY) || '[]'); return Array.isArray(parsed) ? parsed.filter(isColor).slice(0, 8) : []; } catch { return []; } }
export function rememberHolidayColor(color) { if (!isColor(color)) return false; const colors = [color.toLowerCase(), ...readRecentHolidayColors().filter((item) => item.toLowerCase() !== color.toLowerCase())].slice(0, 8); return persist(COMPANY_HOLIDAY_RECENT_COLORS_KEY, colors); }
export function readCompanyHolidayPresets() { try { const parsed = JSON.parse(window.localStorage.getItem(COMPANY_HOLIDAY_PRESETS_KEY) || '[]'); return Array.isArray(parsed) ? parsed.filter((p) => p && typeof p.id === 'string' && String(p.name || '').trim() && isColor(p.color)).map((p) => ({ ...p, name: p.name.trim(), title: String(p.title || p.name).trim(), description: String(p.description || ''), color: p.color.toLowerCase() })) : []; } catch { return []; } }
export function readCompanyHolidays() { try { const parsed = JSON.parse(window.localStorage.getItem(COMPANY_HOLIDAYS_KEY) || '[]'); if (!Array.isArray(parsed)) return []; return parsed.filter((item) => item && typeof item.id === 'string' && isDateKey(item.date) && typeof item.name === 'string' && item.name.trim()).map((item) => ({ ...item, color: isColor(item.color) ? item.color.toLowerCase() : DEFAULT_COLOR, presetId: typeof item.presetId === 'string' ? item.presetId : '' })); } catch { return []; } }
export function addCompanyHoliday({ date, name, description = '', color = DEFAULT_COLOR, presetId = '' }) { if (!isDateKey(date) || !String(name || '').trim() || !isColor(color) || readCompanyHolidays().some((item) => item.date === date && item.name.trim().toLowerCase() === String(name).trim().toLowerCase())) return null; const holiday = { id: `holiday-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, date, name: String(name).trim(), description: String(description).trim(), color: color.toLowerCase(), presetId: String(presetId || '') }; return persist(COMPANY_HOLIDAYS_KEY, [...readCompanyHolidays(), holiday]) ? holiday : null; }
export function updateCompanyHoliday(id, patch) { if (!isDateKey(patch?.date) || !String(patch?.name || '').trim()) return false; const holidays = readCompanyHolidays(); if (!holidays.some((item) => item.id === id)) return false; return persist(COMPANY_HOLIDAYS_KEY, holidays.map((item) => item.id === id ? { ...item, date: patch.date, name: String(patch.name).trim(), description: String(patch.description || '').trim(), color: isColor(patch.color) ? patch.color.toLowerCase() : item.color, presetId: String(patch.presetId || '') } : item)); }
export function deleteCompanyHoliday(id) { const holidays = readCompanyHolidays(); if (!holidays.some((item) => item.id === id)) return false; return persist(COMPANY_HOLIDAYS_KEY, holidays.filter((item) => item.id !== id)); }
export function addCompanyHolidayPreset({ name, title, description = '', color }) { const normalized = String(name || '').trim(); if (!normalized || !String(title || '').trim() || !isColor(color) || readCompanyHolidayPresets().some((p) => p.name.toLowerCase() === normalized.toLowerCase())) return null; const preset = { id: `holiday-preset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: normalized, title: String(title).trim(), description: String(description).trim(), color: color.toLowerCase() }; return persist(COMPANY_HOLIDAY_PRESETS_KEY, [...readCompanyHolidayPresets(), preset]) ? preset : null; }
export function updateCompanyHolidayPreset(id, { name, title, description = '', color }) { const normalized = String(name || '').trim(); const presets = readCompanyHolidayPresets(); if (!normalized || !String(title || '').trim() || !isColor(color) || !presets.some((p) => p.id === id) || presets.some((p) => p.id !== id && p.name.toLowerCase() === normalized.toLowerCase())) return false; const updated = presets.map((p) => p.id === id ? { ...p, name: normalized, title: String(title).trim(), description: String(description).trim(), color: color.toLowerCase() } : p); return persist(COMPANY_HOLIDAY_PRESETS_KEY, updated); }
export function deleteCompanyHolidayPreset(id) { const presets = readCompanyHolidayPresets(); if (!presets.some((p) => p.id === id)) return false; persist(COMPANY_HOLIDAYS_KEY, readCompanyHolidays().map((h) => h.presetId === id ? { ...h, presetId: '' } : h)); return persist(COMPANY_HOLIDAY_PRESETS_KEY, presets.filter((p) => p.id !== id)); }
export function subscribeCompanyHolidays(callback) { window.addEventListener(EVENT, callback); window.addEventListener('storage', callback); return () => { window.removeEventListener(EVENT, callback); window.removeEventListener('storage', callback); }; }
