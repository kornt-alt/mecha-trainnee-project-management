// Verifies local date keys and the date boundaries used by their three callers.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import Projects from '../components/Projects';
import Tasks from '../components/Tasks';
import SummaryCards from '../components/dashboard/SummaryCards';
import { MockDataContext } from '../context/MockDataContext';
import { today, toLocalDateKey } from './localDate';

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
  useLocation: () => ({ pathname: '/projects', state: null }),
  Link: ({ to, children, ...props }) => <a href={to} {...props}>{children}</a>,
}));

jest.mock('./api', () => ({
  useLoad: () => ({ data: null, error: null, loading: false, reload: jest.fn() }),
}));

describe('local date keys', () => {
  test('pads the month and day and preserves the local year boundary', () => {
    expect(toLocalDateKey(new Date(2026, 0, 3))).toBe('2026-01-03');
    expect(toLocalDateKey(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
    expect(toLocalDateKey(new Date(2027, 0, 1))).toBe('2027-01-01');
  });

  const expectedByZone = {
    'Asia/Bangkok': '2027-01-01',
    'America/Los_Angeles': '2026-12-31',
  };
  const expected = expectedByZone[process.env.TZ];
  const timezoneTest = expected ? test : test.skip;

  timezoneTest('uses the local calendar date for an instant near the UTC year boundary', () => {
    const instant = process.env.TZ === 'Asia/Bangkok'
      ? new Date(Date.UTC(2026, 11, 31, 18))
      : new Date(Date.UTC(2027, 0, 1, 3));
    expect(toLocalDateKey(instant)).toBe(expected);
  });

  test('reads today at call time across local midnight', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date(2026, 11, 31, 23, 59));
      expect(today()).toBe('2026-12-31');
      jest.setSystemTime(new Date(2027, 0, 1));
      expect(today()).toBe('2027-01-01');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('date-key consumers', () => {
  let container;
  let root;
  let previousActEnvironment;

  beforeEach(() => {
    previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
    window.IS_REACT_ACT_ENVIRONMENT = true;
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 29, 12));
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.useRealTimers();
    window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  });

  function render(component, overrides) {
    const context = {
      projects: [], tasks: [], deliverables: [], projectCosts: [], actorId: 'emp-008',
      org: { divisions: [], sections: [], teams: [] },
      access: {
        canManage: () => true, canDeleteProject: () => false, canCreateProject: true,
        isAdmin: true, roleIn: () => '', ownsByScope: () => false,
      },
      ...overrides,
    };
    act(() => root.render(<MockDataContext.Provider value={context}>{component}</MockDataContext.Provider>));
  }

  test('Projects preserves urgency order, ties, and the new project start date', () => {
    const projects = [
      ['Later', '2027-01-06'], ['Window end', '2027-01-05'],
      ['Due today', '2026-12-29'], ['Overdue', '2026-12-28'], ['Same deadline', '2026-12-29'],
    ].map(([name, dueDate], id) => ({ id, name, dueDate, status: 'planning' }));
    render(<Projects />, { projects });
    expect([...container.querySelectorAll('.project-card-title')].map((item) => item.textContent.trim()))
      .toEqual(['Overdue', 'Due today', 'Same deadline', 'Window end', 'Later']);

    act(() => container.querySelector('button').click());
    const dateInputs = [...document.querySelectorAll('[role="dialog"] input[type="date"]')];
    expect(dateInputs.map((input) => input.value)).toEqual(['2026-12-29', '']);
  });

  test('Tasks marks only open tasks before today as overdue in both views', () => {
    const tasks = [
      ['Overdue', '2026-12-28', 'in_progress'], ['Due today', '2026-12-29', 'in_progress'],
      ['No deadline', null, 'in_progress'], ['Completed', '2026-12-28', 'completed'],
    ].map(([title, dueDate, status], id) => ({ id, title, dueDate, status, assigneeId: 'emp-008' }));
    render(<Tasks />, { tasks });
    const overdueTitles = (selector) => [...container.querySelectorAll(selector)]
      .filter((item) => item.querySelector('span.text-danger.fw-semibold'))
      .map((item) => tasks.find(({ title }) => item.textContent.includes(title))?.title);

    expect(container.querySelectorAll('.task-table tbody tr')).toHaveLength(4);
    expect(overdueTitles('.task-table tbody tr')).toEqual(['Overdue']);
    act(() => container.querySelectorAll('.btn-group button')[1].click());
    expect(container.querySelectorAll('.kanban-card')).toHaveLength(4);
    expect(overdueTitles('.kanban-card')).toEqual(['Overdue']);
  });

  test('SummaryCards includes both ends of the seven-day window and excludes closed projects', () => {
    const projects = [
      ['2026-12-28', 'planning'], ['2026-12-29', 'planning'], ['2027-01-05', 'on_hold'],
      ['2027-01-06', 'planning'], ['2027-01-01', 'done'], ['2027-01-01', 'completed'],
      ['2027-01-01', 'cancelled'], [null, 'planning'],
    ].map(([dueDate, status]) => ({ dueDate, status }));
    render(<SummaryCards projects={projects} />);
    const values = [...container.querySelectorAll('.summary-card-value')].map((item) => item.textContent);
    expect(values).toEqual(['8', '0', '1', '2']);
  });
});
