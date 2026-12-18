// Stores user-private personal event templates and recent colors.
import { DEFAULT_PERSONAL_EVENT_COLOR } from './personalCalendarEvents';

const PRESET_EVENT = 'mecha-personal-calendar-preferences-change';
const presetKey = (userId) => `mecha.personal-calendar-presets.v1.${encodeURIComponent(String(userId || ''))}`;
const colorsKey = (userId) => `mecha.personal-calendar-recent-colors.v1.${encodeURIComponent(String(userId || ''))}`;
const validColor = (color) => /^#[\da-f]{6}$/i.test(String(color || ''));
const save = (key, value) => { try { window.localStorage.setItem(key, JSON.stringify(value)); window.dispatchEvent(new Event(PRESET_EVENT)); return true; } catch { return false; } };
const id = () => `personal-preset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function readPersonalEventPresets(userId) {
  if (!userId) return [];
  try { const parsed = JSON.parse(localStorage.getItem(presetKey(userId)) || '[]'); return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.id === 'string' && String(item.name || '').trim() && String(item.title || '').trim() && validColor(item.color)).map((item) => ({ id: item.id, name: item.name.trim(), title: item.title.trim(), color: item.color.toLowerCase(), description: String(item.description || '') })) : []; } catch { return []; }
}
export function addPersonalEventPreset(userId, { name, title, color, description = '' }) {
  const normalized = String(name || '').trim(); if (!userId || !normalized || !String(title || '').trim() || !validColor(color) || readPersonalEventPresets(userId).some((p) => p.name.toLowerCase() === normalized.toLowerCase())) return null;
  const item = { id: id(), name: normalized, title: String(title).trim(), color: color.toLowerCase(), description: String(description || '').trim() };
  return save(presetKey(userId), [...readPersonalEventPresets(userId), item]) ? item : null;
}
export function updatePersonalEventPreset(userId, presetId, patch) {
  const presets = readPersonalEventPresets(userId); const name = String(patch?.name || '').trim();
  if (!name || !String(patch?.title || '').trim() || !validColor(patch?.color) || !presets.some((p) => p.id === presetId) || presets.some((p) => p.id !== presetId && p.name.toLowerCase() === name.toLowerCase())) return false;
  return save(presetKey(userId), presets.map((p) => p.id === presetId ? { ...p, name, title: String(patch.title).trim(), color: patch.color.toLowerCase(), description: String(patch.description || '').trim() } : p));
}
export function deletePersonalEventPreset(userId, presetId) { const presets = readPersonalEventPresets(userId); if (!presets.some((p) => p.id === presetId)) return false; return save(presetKey(userId), presets.filter((p) => p.id !== presetId)); }
export function readPersonalRecentColors(userId) { if (!userId) return []; try { const parsed = JSON.parse(localStorage.getItem(colorsKey(userId)) || '[]'); return Array.isArray(parsed) ? parsed.filter(validColor).map((color) => color.toLowerCase()).filter((color, index, colors) => colors.indexOf(color) === index).slice(0, 8) : []; } catch { return []; } }
export function rememberPersonalColor(userId, color) { if (!userId || !validColor(color)) return false; const normalized = color.toLowerCase(); return save(colorsKey(userId), [normalized, ...readPersonalRecentColors(userId).filter((item) => item.toLowerCase() !== normalized)].slice(0, 8)); }
export function defaultPersonalColor() { return DEFAULT_PERSONAL_EVENT_COLOR; }
export function subscribePersonalCalendarPreferences(callback) { window.addEventListener(PRESET_EVENT, callback); window.addEventListener('storage', callback); return () => { window.removeEventListener(PRESET_EVENT, callback); window.removeEventListener('storage', callback); }; }
