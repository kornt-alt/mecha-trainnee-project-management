// Verifies fixture normalization and source-local admin changes without mutating API records.
import { applyCompanyCalendarLocalChanges, normalizeCalendarDate, normalizeCalendarTitle, normalizeCompanyCalendarRecords, presentCalendarColor, suppressCompanyCalendarEvent, updateCompanyCalendarOverride, COMPANY_CALENDAR_OVERRIDES_KEY, COMPANY_CALENDAR_SUPPRESSIONS_KEY } from './companyCalendar';

beforeEach(() => window.localStorage.clear());
test('normalizes dates and safe title markup without timezone conversion', () => {
  expect(normalizeCalendarDate('2026-12-05T01:00:00')).toBe('2026-12-05');
  expect(normalizeCalendarDate('2026-12-05')).toBe('2026-12-05');
  expect(normalizeCalendarTitle('วันพ่อ<br>แห่งชาติ')).toBe('วันพ่อ\nแห่งชาติ');
});
test('keeps only titled events and filters by inclusive calendar date', () => {
  const records = normalizeCompanyCalendarRecords([{ start: '2026-12-01', title: ' ' }, { display: 'background', start: '2026-12-05' }, { start: '2026-12-05T01:00:00', title: 'Holiday' }, { start: '2026-12-31T01:00:00', title: 'End' }], '2026-12-05', '2026-12-31');
  expect(records.events.map((item) => item.title)).toEqual(['Holiday', 'End']);
});
test('overrides and suppressions are local while source records remain unchanged', () => {
  const original = { start: '2026-12-05T01:00:00', title: 'Holiday' };
  const event = normalizeCompanyCalendarRecords([original]).events[0];
  expect(updateCompanyCalendarOverride(event.id, { date: '2026-12-06', title: 'Updated' })).toBe(true);
  expect(applyCompanyCalendarLocalChanges([event])[0].title).toBe('Updated');
  expect(original).toEqual({ start: '2026-12-05T01:00:00', title: 'Holiday' });
  expect(suppressCompanyCalendarEvent(event.id)).toBe(true);
  expect(applyCompanyCalendarLocalChanges([event])).toEqual([]);
  expect(localStorage.getItem(COMPANY_CALENDAR_OVERRIDES_KEY)).toContain('Updated');
  expect(localStorage.getItem(COMPANY_CALENDAR_SUPPRESSIONS_KEY)).toContain(event.id);
});

test('uses stable identity independent of source ordering and retains marker metadata', () => {
  const first = normalizeCompanyCalendarRecords([{ start: '2026-12-31T01:00:00', title: 'End' }, { display: 'background', start: '2026-12-05', color: '#fff' }]);
  const second = normalizeCompanyCalendarRecords([{ display: 'background', start: '2026-12-05', color: '#fff' }, { start: '2026-12-31T01:00:00', title: 'End' }]);
  expect(first.events[0].id).toBe(second.events[0].id);
  expect(first.backgroundMarkers).toHaveLength(1);
  expect(first.backgroundMarkers[0].raw).not.toBe(first.backgroundMarkers[0]);
});

test('presents valid Minebea colors as distinguishable soft pastels and rejects invalid values', () => { expect(presentCalendarColor('#FF0000')).toBe('rgb(255, 140, 140)'); expect(presentCalendarColor('#00FF00')).toBe('rgb(140, 255, 140)'); expect(presentCalendarColor('url(x)')).toBe(''); });
