// Characterizes the date boundaries used by the Batch 2 consumers.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import Reports from '../components/Reports';
import Workload from '../components/Workload';
import { groupMyTasks } from '../components/dashboard/MyWork';
import { MockDataContext } from '../context/MockDataContext';
import { projectHealth } from './executiveMetrics';
import { memberWorkloadSummary, sortByUrgency } from './workload';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('../components/reports/ExecutiveOverview', () => () => null);

const instant = new Date('2026-12-31T18:00:00Z');
const employee = { id: 'employee', name: 'Employee' };
const task = (id, dueDate, overrides) => ({
  id, title: id, dueDate, status: 'in_progress', assigneeId: employee.id,
  projectId: 1, size: 'small', priority: 'normal', ...overrides,
});
const tasks = [
  task('Past', '2026-12-30'),
  task('At boundary', '2026-12-31'),
  task('Following day', '2027-01-01'),
  task('End of window in Bangkok', '2027-01-08', { priority: 'high' }),
  task('Beyond window', '2027-01-09', { priority: 'urgent' }),
  task('Completed', '2026-12-30', { status: 'completed' }),
  task('No deadline', null),
];
const expectedByZone = {
  'Asia/Bangkok': { today: '2027-01-01', count: 2, dueIds: ['Past', 'At boundary', 'Following day', 'End of window in Bangkok'] },
  'America/Los_Angeles': { today: '2026-12-31', count: 1, dueIds: ['Past', 'At boundary', 'Following day'] },
};
const zone = expectedByZone[process.env.TZ];
const testInZone = zone ? test : test.skip;

describe('reports and workload date boundaries', () => {
  let root;
  let container;
  let previousActEnvironment;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(instant);
    previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
    window.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    jest.useRealTimers();
  });

  function render(component) {
    const value = { projects: [], teams: [], peopleInView: [employee], tasks };
    act(() => root.render(<MockDataContext.Provider value={value}>{component}</MockDataContext.Provider>));
  }

  testInZone('Reports counts open tasks strictly before the local day', () => {
    render(<Reports />);
    expect(container.querySelector('.h3.text-danger').firstChild.textContent.trim()).toBe(String(zone.count));
  });

  testInZone('Workload rows retain their overdue presentation and urgency order', () => {
    render(<Workload />);
    act(() => container.querySelector('.workload-member-row').click());
    const rows = [...container.querySelectorAll('.workload-member-tasks li')];
    const titles = (items) => items.map((item) => item.querySelector('.workload-task-title').firstChild.textContent);
    expect(titles(rows)).toEqual(zone.count === 2
      ? ['Past', 'At boundary', 'End of window in Bangkok', 'Following day', 'Beyond window', 'No deadline']
      : ['Past', 'At boundary', 'Following day', 'Beyond window', 'End of window in Bangkok', 'No deadline']);
    expect(titles(rows.filter((item) => item.querySelector('.workload-task-meta .text-danger'))))
      .toEqual(zone.dueIds.slice(0, zone.count));
  });

  testInZone('project health reads the clock on each call and respects an explicit date key', () => {
    const project = { status: 'in_progress', dueDate: '2026-12-31' };
    expect(projectHealth(project)).toEqual(projectHealth(project, [], { today: zone.today }));
    expect(projectHealth(project).level).toBe(zone.count === 2 ? 'late' : 'on_track');
    jest.setSystemTime(new Date(2026, 11, 31));
    expect(projectHealth(project).level).toBe('on_track');
    expect(projectHealth(project, [], { today: '2027-01-01' }).level).toBe('late');
  });
});

testInZone('My Work uses the supplied local day and includes the seventh day', () => {
  const { due } = groupMyTasks(tasks, employee.id, instant);
  expect(due.map(({ id, overdue }) => [id, overdue]))
    .toEqual(zone.dueIds.map((id, index) => [id, index < zone.count]));
});

testInZone('workload summaries and urgency sorting use supplied local boundaries', () => {
  const { rows: [row] } = memberWorkloadSummary([employee], tasks, { now: instant });
  expect(row).toMatchObject({ overdue: zone.count, dueThisWeek: zone.dueIds.length - zone.count, points: 6 });
  const shuffled = [tasks[4], tasks[3], tasks[2], tasks[1]];
  expect(sortByUrgency(shuffled, instant).map(({ id }) => id)).toEqual(zone.count === 2
    ? ['At boundary', 'End of window in Bangkok', 'Following day', 'Beyond window']
    : ['At boundary', 'Following day', 'Beyond window', 'End of window in Bangkok']);
});
