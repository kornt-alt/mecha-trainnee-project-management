// Protects the original month names and their Calendar and budget chart consumers.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import CalendarDropdown from '../components/common/CalendarDropdown';
import { formatThaiMonth } from '../components/BudgetBarChart/budgetBarChartData';
import { MockDataContext } from '../context/MockDataContext';

const originalNames = [
  "\u0e21\u0e01\u0e23\u0e32\u0e04\u0e21",
  "\u0e01\u0e38\u0e21\u0e20\u0e32\u0e1e\u0e31\u0e19\u0e18\u0e4c",
  "\u0e21\u0e35\u0e19\u0e32\u0e04\u0e21",
  "\u0e40\u0e21\u0e29\u0e32\u0e22\u0e19",
  "\u0e1e\u0e24\u0e29\u0e20\u0e32\u0e04\u0e21",
  "\u0e21\u0e34\u0e16\u0e38\u0e19\u0e32\u0e22\u0e19",
  "\u0e01\u0e23\u0e01\u0e0e\u0e32\u0e04\u0e21",
  "\u0e2a\u0e34\u0e07\u0e2b\u0e32\u0e04\u0e21",
  "\u0e01\u0e31\u0e19\u0e22\u0e32\u0e22\u0e19",
  "\u0e15\u0e38\u0e25\u0e32\u0e04\u0e21",
  "\u0e1e\u0e24\u0e28\u0e08\u0e34\u0e01\u0e32\u0e22\u0e19",
  "\u0e18\u0e31\u0e19\u0e27\u0e32\u0e04\u0e21",
];

test('exports exactly the original month names in order as an immutable array', () => {
  const { THAI_MONTH_NAMES_FULL } = require('./thaiMonths');
  expect(THAI_MONTH_NAMES_FULL).toEqual(originalNames);
  expect(Object.isFrozen(THAI_MONTH_NAMES_FULL)).toBe(true);
});

test('budget range formatting preserves all month names, years, and fallbacks', () => {
  expect(originalNames.map((name, index) => formatThaiMonth(`2026-${String(index + 1).padStart(2, '0')}`)))
    .toEqual(originalNames.map((name) => `${name} 2569`));
  expect(formatThaiMonth(null)).toBe('');
  expect(formatThaiMonth(202601)).toBe('');
  expect(formatThaiMonth('2026-13')).toBe('2026-13');
});

test('calendar preserves its heading and the order of its month picker', () => {
  const previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  try {
    act(() => root.render(
      <MockDataContext.Provider value={{ tasks: [] }}>
        <CalendarDropdown isOpen onClose={jest.fn()} currentTime={new Date(2026, 0, 15, 12)} />
      </MockDataContext.Provider>,
    ));
    const heading = container.querySelector('.calendar-month-name');
    expect(heading.textContent).toBe(originalNames[0]);
    act(() => heading.closest('button').click());
    const choices = [...container.querySelectorAll('.quick-month-btn')];
    expect(choices.map((button) => button.textContent)).toEqual(originalNames);
    act(() => choices[11].click());
    expect(container.querySelector('.calendar-month-name').textContent).toBe(originalNames[11]);
  } finally {
    act(() => root.unmount());
    container.remove();
    window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
});
