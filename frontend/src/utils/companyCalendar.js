// Normalizes read-only company calendar records and stores source-specific local changes.
import { COMPANY_CALENDAR_FIXTURES } from './companyCalendarFixtures';

export const COMPANY_CALENDAR_OVERRIDES_KEY = 'mecha.company-calendar-overrides.v1';
export const COMPANY_CALENDAR_SUPPRESSIONS_KEY = 'mecha.company-calendar-suppressions.v1';
const EVENT = 'mecha-company-calendar-overrides-change';

export function normalizeCalendarTitle(value) { return String(value || '').replace(/<br\s*\/?>/gi, '\n').trim(); }
export function shortCalendarTitle(value) {
  const title = normalizeCalendarTitle(value).replace(/\s+/g, ' ');
  const known = { 'วันพ่อแห่งชาติ': 'วันพ่อ', 'วันแม่แห่งชาติ': 'วันแม่', 'วันขึ้นปีใหม่': 'ปีใหม่' };
  return known[title] || (title.length > 18 ? `${title.slice(0, 17)}…` : title);
}
export function compareCalendarTitle(value) { return normalizeCalendarTitle(value).replace(/\s+/g, ' ').trim().toLocaleLowerCase(); }
export function normalizeCalendarDate(value) {
  const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})(?:T|$)/);
  if (!match) return null;
  const date = new Date(`${match[1]}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === match[1] ? match[1] : null;
}
// Identity is a hash of immutable source fields; identical source rows necessarily collide until the backend supplies IDs.
function canonicalRecord(record, date, title, displayType, imageUrl) {
  return [date, String(record.start || ''), compareCalendarTitle(title), displayType, imageUrl].join('|');
}
function stableId(canonical) {
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i += 1) { hash ^= canonical.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return `company-api-${(hash >>> 0).toString(16)}`;
}
export function normalizeCompanyCalendarRecord(record) {
  if (!record || typeof record !== 'object') return null;
  const date = normalizeCalendarDate(record.start);
  if (!date) return null;
  const title = normalizeCalendarTitle(record.title);
  const imageUrl = typeof record.image_url === 'string' ? record.image_url : '';
  const displayType = record.display === 'background' ? 'background' : imageUrl && !title ? 'image-marker' : title ? 'event' : 'unknown';
  const canonical = canonicalRecord(record, date, title, displayType, imageUrl);
  return { id: stableId(canonical), canonical, date, title, displayType, color: typeof record.color === 'string' ? record.color : '', imageUrl, overlap: typeof record.overlap === 'string' ? record.overlap : '', raw: { ...record } };
}
export function normalizeCompanyCalendarRecords(records = COMPANY_CALENDAR_FIXTURES, start, end) {
  const all = records.map(normalizeCompanyCalendarRecord).filter(Boolean).filter((item) => (!start || item.date >= start) && (!end || item.date <= end));
  return { events: all.filter((item) => item.displayType === 'event'), backgroundMarkers: all.filter((item) => item.displayType === 'background'), imageMarkers: all.filter((item) => item.displayType === 'image-marker'), unknown: all.filter((item) => item.displayType === 'unknown') };
}
function readMap(key) { try { const value = JSON.parse(window.localStorage.getItem(key) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; } }
function save(key, value) { try { window.localStorage.setItem(key, JSON.stringify(value)); window.dispatchEvent(new Event(EVENT)); return true; } catch { return false; } }
export function readCompanyCalendarOverrides() { return readMap(COMPANY_CALENDAR_OVERRIDES_KEY); }
export function readCompanyCalendarSuppressions() { return readMap(COMPANY_CALENDAR_SUPPRESSIONS_KEY); }
export function updateCompanyCalendarOverride(id, patch, source) { const next = { ...readCompanyCalendarOverrides(), [id]: { sourceCanonical: source?.canonical || '', ...patch, title: normalizeCalendarTitle(patch?.title), date: normalizeCalendarDate(patch?.date) } }; return next[id].date && next[id].title ? save(COMPANY_CALENDAR_OVERRIDES_KEY, next) : false; }
export function suppressCompanyCalendarEvent(id, source) { return save(COMPANY_CALENDAR_SUPPRESSIONS_KEY, { ...readCompanyCalendarSuppressions(), [id]: { sourceCanonical: source?.canonical || '' } }); }
export function subscribeCompanyCalendarChanges(callback) { window.addEventListener(EVENT, callback); window.addEventListener('storage', callback); return () => { window.removeEventListener(EVENT, callback); window.removeEventListener('storage', callback); }; }
export function applyCompanyCalendarLocalChanges(events) { const overrides = readCompanyCalendarOverrides(); const suppressions = readCompanyCalendarSuppressions(); return events.filter((event) => !suppressions[event.id]).map((event) => overrides[event.id] ? { ...event, ...overrides[event.id], source: 'company-api-override' } : { ...event, source: 'company-api' }); }

export function loadCompanyCalendarFixtures(records = COMPANY_CALENDAR_FIXTURES) {
  try { return { data: normalizeCompanyCalendarRecords(records).events, loading: false, error: null }; }
  catch (error) { return { data: [], loading: false, error: error?.message || 'โหลดข้อมูลปฏิทินไม่สำเร็จ' }; }
}

// Keep upstream category colors distinct while making them quiet enough for the compact calendar.
export function presentCalendarColor(value) {
  const match = String(value || '').trim().match(/^#([0-9a-f]{6})$/i);
  if (!match) return '';
  const rgb = match[1].match(/../g).map((part) => parseInt(part, 16));
  return `rgb(${rgb.map((channel) => Math.round(channel + (255 - channel) * 0.55)).join(', ')})`;
}
