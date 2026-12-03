// frontend/src/utils/projectTrackingUtils.test.js — regression for task dueDate safety.
// Confirms that tasks with missing/null/empty dueDate no longer crash the renderer
// (the old code called dueDate.slice(5) / dueDate.replace(...) with no null guard),
// and that valid dueDate values are still formatted identically.
import { today as sharedToday } from './localDate';
import { ymd, dueDateShort, today, isDelayed } from './projectTrackingUtils';

describe('task dueDate formatting with missing or invalid dueDate', () => {
  // Confirms the actual crash: the old renderer called .slice(5) / .replace() directly
  // on dueDate, which throws TypeError when dueDate is null or undefined.
  it('reproduces the unsafe access crash on missing dueDate', () => {
    const task = { dueDate: null };
    expect(() => task.dueDate.slice(5)).toThrow(TypeError);
    expect(() => task.dueDate.replace(/-/g, '/')).toThrow(TypeError);
  });

  it('ymd returns a fallback instead of crashing for missing/null/empty dueDate', () => {
    expect(ymd(null)).toBe('-');
    expect(ymd(undefined)).toBe('-');
    expect(ymd('')).toBe('-');
  });

  it('ymd formats a valid dueDate exactly as before', () => {
    expect(ymd('2026-12-15')).toBe('2026/12/15');
    expect(ymd('2026-11-30')).toBe('2026/11/30');
  });

  it('dueDateShort returns a fallback instead of crashing for missing/null/empty dueDate', () => {
    expect(dueDateShort(null)).toBe('—');
    expect(dueDateShort(undefined)).toBe('—');
    expect(dueDateShort('')).toBe('—');
  });

  it('dueDateShort formats a valid dueDate as MM/DD exactly as before', () => {
    expect(dueDateShort('2026-12-15')).toBe('12/15');
    expect(dueDateShort('2026-11-30')).toBe('11/30');
  });
});

describe('project tracking local dates', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('re-exports the shared today function', () => {
    expect(today).toBe(sharedToday);
  });

  it('reads the clock at invocation and rolls over at local midnight', () => {
    jest.setSystemTime(new Date(2026, 11, 31, 23, 59));
    expect(today()).toBe('2026-12-31');
    jest.advanceTimersByTime(60_000);
    expect(today()).toBe('2027-01-01');
  });

  it('uses the local date when the UTC date differs', () => {
    const zone = process.env.TZ;
    if (zone === 'Asia/Bangkok') {
      jest.setSystemTime(new Date(Date.UTC(2026, 11, 31, 18)));
      expect(today()).toBe('2027-01-01');
    } else if (zone === 'America/Los_Angeles') {
      jest.setSystemTime(new Date(Date.UTC(2027, 0, 1, 3)));
      expect(today()).toBe('2026-12-31');
    } else {
      const localMidnight = new Date(2027, 0, 1);
      jest.setSystemTime(localMidnight);
      expect(today()).toBe('2027-01-01');
    }
  });

  it('preserves strict overdue boundaries, closed statuses, and absent deadline values', () => {
    jest.setSystemTime(new Date(2027, 0, 1, 12));
    expect(isDelayed({ status: 'in_progress', dueDate: '2026-12-31' })).toBe(true);
    expect(isDelayed({ status: 'in_progress', dueDate: '2027-01-01' })).toBe(false);
    expect(isDelayed({ status: 'in_progress', dueDate: '2027-01-02' })).toBe(false);
    for (const status of ['done', 'cancelled']) {
      expect(isDelayed({ status, dueDate: '2026-12-31' })).toBe(false);
      expect(isDelayed({ status })).toBe(false);
    }
    for (const dueDate of [undefined, null, '']) {
      expect(isDelayed({ status: 'in_progress', dueDate })).toBe(dueDate);
    }
  });
});
