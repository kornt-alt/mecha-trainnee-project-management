// Verifies safe date-only company holiday persistence without touching task records.
import { addCompanyHoliday, COMPANY_HOLIDAYS_KEY, deleteCompanyHoliday, readCompanyHolidays, updateCompanyHoliday } from './companyHolidays';

beforeEach(() => window.localStorage.removeItem(COMPANY_HOLIDAYS_KEY));

test('safely parses malformed storage and rejects malformed records', () => {
  window.localStorage.setItem(COMPANY_HOLIDAYS_KEY, '{bad');
  expect(readCompanyHolidays()).toEqual([]);
  window.localStorage.setItem(COMPANY_HOLIDAYS_KEY, JSON.stringify([{ id: 'bad', date: '2026-02-30', name: 'Invalid' }, { id: 'ok', date: '2026-02-28', name: 'Valid' }]));
  expect(readCompanyHolidays()).toEqual([{ id: 'ok', date: '2026-02-28', name: 'Valid' }]);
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
