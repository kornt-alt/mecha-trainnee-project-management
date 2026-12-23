// Verifies safe date-only company holiday persistence without touching task records.
import { companyHolidayColorPresentation, companyHolidayTextColor, resolveCompanyHolidayColor, addCompanyHoliday, addCompanyHolidayPreset, COMPANY_HOLIDAYS_KEY, COMPANY_HOLIDAY_PRESETS_KEY, deleteCompanyHoliday, deleteCompanyHolidayPreset, readCompanyHolidays, readCompanyHolidayPresets, updateCompanyHoliday, updateCompanyHolidayPreset } from './companyHolidays';

beforeEach(() => window.localStorage.removeItem(COMPANY_HOLIDAYS_KEY));

test('safely parses malformed storage and rejects malformed records', () => {
  window.localStorage.setItem(COMPANY_HOLIDAYS_KEY, '{bad');
  expect(readCompanyHolidays()).toEqual([]);
  window.localStorage.setItem(COMPANY_HOLIDAYS_KEY, JSON.stringify([{ id: 'bad', date: '2026-02-30', name: 'Invalid' }, { id: 'ok', date: '2026-02-28', name: 'Valid' }]));
  expect(readCompanyHolidays()).toEqual([{ id: 'ok', date: '2026-02-28', name: 'Valid', color: '#f08070', presetId: '' }]);
});

test('supports multiple holidays per day and add/edit/delete CRUD', () => {
  const first = addCompanyHoliday({ date: '2026-01-01', name: 'New year' });
  const second = addCompanyHoliday({ date: '2026-01-01', name: 'Company day' });
  expect(readCompanyHolidays()).toHaveLength(2);
  expect(updateCompanyHoliday(first.id, { date: '2026-01-02', name: 'Updated', description: 'Closed' })).toBe(true);
  expect(readCompanyHolidays().find(({ id }) => id === first.id)).toMatchObject({ date: '2026-01-02', name: 'Updated', description: 'Closed' });
  expect(deleteCompanyHoliday(second.id)).toBe(true);
  expect(readCompanyHolidays()).toHaveLength(1);
});

test('rejects invalid date/name and safely handles storage write errors', () => {
  expect(addCompanyHoliday({ date: '2026-02-30', name: 'No' })).toBeNull();
  const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(addCompanyHoliday({ date: '2026-01-01', name: 'Holiday' })).toBeNull();
  setItem.mockRestore();
});


test('manages shared presets and updates or safely detaches linked holidays', () => {
  const preset = addCompanyHolidayPreset({ name: 'Company coral', title: 'Coral day', description: 'Annual', color: '#ef765f' });
  expect(preset).toMatchObject({ name: 'Company coral', color: '#ef765f' });
  expect(addCompanyHolidayPreset({ name: ' company CORAL ', title: 'Duplicate', color: '#ffffff' })).toBeNull();
  const holiday = addCompanyHoliday({ date: '2026-03-01', name: 'Founding day', color: preset.color, presetId: preset.id });
  expect(updateCompanyHolidayPreset(preset.id, { name: 'Updated coral', title: 'Updated day', description: 'Changed', color: '#cc5544' })).toBe(true);
  expect(readCompanyHolidays().find(({ id }) => id === holiday.id)).toMatchObject({ presetId: preset.id, color: '#ef765f' });
  expect(deleteCompanyHolidayPreset(preset.id)).toBe(true);
  expect(readCompanyHolidays().find(({ id }) => id === holiday.id)).toMatchObject({ presetId: '', color: '#ef765f' });
  expect(readCompanyHolidayPresets()).toEqual([]);
});

test('rejects invalid preset colors and names', () => {
  expect(addCompanyHolidayPreset({ name: '', title: 'Bad', color: '#ffffff' })).toBeNull();
  expect(addCompanyHolidayPreset({ name: 'Bad', title: 'Bad', color: 'red' })).toBeNull();
  window.localStorage.setItem(COMPANY_HOLIDAY_PRESETS_KEY, '{bad');
  expect(readCompanyHolidayPresets()).toEqual([]);
});

test('prevents duplicate holiday titles on the same date', () => {
  expect(addCompanyHoliday({ date: '2026-05-01', name: 'Labour Day', color: '#f08070' })).not.toBeNull();
  expect(addCompanyHoliday({ date: '2026-05-01', name: ' labour day ', color: '#ef765f' })).toBeNull();
});

test('resolves valid record colors and uses green only for missing or invalid values', () => {
  expect(resolveCompanyHolidayColor('#FFA500')).toBe('#FFA500');
  expect(resolveCompanyHolidayColor('#00AA55')).toBe('#00AA55');
  expect(resolveCompanyHolidayColor(null)).toBe('#E8F5E9');
  expect(resolveCompanyHolidayColor('not-a-color')).toBe('#E8F5E9');
  expect(companyHolidayTextColor('#FFA500')).toBe('#000000');
  expect(companyHolidayTextColor('#00AA55')).toBe('#000000');
  expect(companyHolidayTextColor('#000000')).toBe('#000000');
});


test.each([
  ['#FFA500', { background: '#FFE4B3', accent: '#FFC559', text: '#000000' }],
  ['#00AA55', { background: '#B3E6CC', accent: '#59C891', text: '#000000' }],
  [null, { background: '#E8F5E9', accent: '#F0F9F1', text: '#000000' }],
])('derives consistent pastel and accent colors for %s', (source, expected) => {
  expect(companyHolidayColorPresentation(source)).toEqual(expected);
});
