// Regression coverage for deadline date validation and employee-task role inclusion.
import { deadlineEntriesForView, deadlineRoleFor, isValidDateKey, taskDeadlineStatus } from '../utils/workload';
import { deadlineTaskSummary, resolveDeadlineResponsibleEmployees, uniqueDeadlineTasks } from './Workload';

describe('Employee deadline view rules', () => {
  it('resolves current responsible employee names and deduplicates the primary assignee', () => {
    const employees = [{ id: 'e1', name: 'Ari' }, { id: 'e2', name: 'Bee' }];
    expect(resolveDeadlineResponsibleEmployees({ assigneeId: 'e1', collaborators: ['e2', 'e2', 'missing'], reviewerId: 'e3' }, employees))
      .toEqual([{ employee: employees[0], role: 'owner' }, { employee: employees[1], role: 'collaborator' }]);
  });
  it('groups shared employee entries into one task and summarizes rendered task cards once', () => {
    const shared = { id: 't1', deadlineStatus: 'overdue' };
    const upcoming = { id: 't2', deadlineStatus: 'soon' };
    const grouped = uniqueDeadlineTasks([
      { employee: { id: 'e1' }, tasks: [shared, upcoming] },
      { employee: { id: 'e2' }, tasks: [{ ...shared, title: 'duplicate copy' }] },
    ]);
    expect(grouped.map((task) => task.id)).toEqual(['t1', 't2']);
    expect(deadlineTaskSummary(grouped)).toEqual({ overdue: 1, withinWeek: 1, total: 2 });
  });

  it('applies selected employee/team rows before task grouping and preserves reviewer-only tasks', () => {
    const task = { id: 'review-task', deadlineStatus: 'today', reviewerId: 'e1', status: 'pending_review', responsibleEmployees: [] };
    const rows = [{ employee: { id: 'e1' }, tasks: [task] }];
    const teams = [{ id: 'team-a', memberEmployeeIds: ['e1'] }, { id: 'team-b', memberEmployeeIds: ['e2'] }];
    expect(uniqueDeadlineTasks(rows)).toEqual([task]);
    expect(uniqueDeadlineTasks(rows.filter((row) => row.employee.id === 'e2'))).toEqual([]);
    expect(deadlineTaskSummary(uniqueDeadlineTasks(rows))).toEqual({ overdue: 0, withinWeek: 1, total: 1 });
    expect(deadlineEntriesForView(rows, teams, 'team-b', 'teams')).toEqual([]);
  });

  it('rejects impossible and malformed date-only values', () => {
    expect(isValidDateKey('2026-02-28')).toBe(true);
    expect(isValidDateKey('2026-02-30')).toBe(false);
    expect(isValidDateKey('2026-2-03')).toBe(false);
    expect(isValidDateKey('')).toBe(false);
  });

  it('classifies overdue, today, next seven days, and later dates', () => {
    const today = '2026-12-14';
    const weekEnd = '2026-12-21';
    expect(taskDeadlineStatus({ dueDate: '2026-12-13' }, today, weekEnd)).toBe('overdue');
    expect(taskDeadlineStatus({ dueDate: today }, today, weekEnd)).toBe('today');
    expect(taskDeadlineStatus({ dueDate: weekEnd }, today, weekEnd)).toBe('soon');
    expect(taskDeadlineStatus({ dueDate: '2026-12-22' }, today, weekEnd)).toBe('upcoming');
    expect(taskDeadlineStatus({ dueDate: '2026-02-30' }, today, weekEnd)).toBe('undated');
  });

  it('assigns one role per employee and includes reviewers only during review', () => {
    const task = { status: 'pending_review', assigneeId: 'e1', collaborators: ['e2', 'e2'], reviewerId: 'e3' };
    expect(deadlineRoleFor(task, 'e1')).toBe('owner');
    expect(deadlineRoleFor(task, 'e2')).toBe('collaborator');
    expect(deadlineRoleFor(task, 'e3')).toBe('reviewer');
    expect(deadlineRoleFor({ ...task, status: 'in_progress' }, 'e3')).toBeNull();
    expect(deadlineRoleFor({ ...task, status: 'completed' }, 'e1')).toBeNull();
    expect(deadlineRoleFor({ ...task, reviewerId: 'e2' }, 'e2')).toBe('collaborator');
  });

  it('includes employees without teams in team-mode entries and counts overlapping memberships as rendered', () => {
    const overdue = { id: 't1', deadlineStatus: 'overdue' };
    const soon = { id: 't2', deadlineStatus: 'soon' };
    const rows = [
      { employee: { id: 'e1' }, tasks: [overdue] },
      { employee: { id: 'e2' }, tasks: [soon] },
      { employee: { id: 'e3' }, tasks: [{ id: 't3', deadlineStatus: 'undated' }] },
    ];
    const teams = [
      { id: 'a', memberEmployeeIds: ['e1', 'e2'] },
      { id: 'b', memberEmployeeIds: ['e2'] },
    ];
    const teamEntries = deadlineEntriesForView(rows, teams, 'all', 'teams');
    expect(teamEntries.map((task) => task.id)).toEqual(['t1', 't2', 't2', 't3']);
    expect(teamEntries.filter((task) => task.deadlineStatus === 'overdue')).toHaveLength(1);
    expect(teamEntries.filter((task) => ['today', 'soon'].includes(task.deadlineStatus))).toHaveLength(2);
    expect(deadlineEntriesForView(rows, teams, 'a', 'teams').map((task) => task.id)).toEqual(['t1', 't2', 't3']);
  });

  it('counts individual employee-task rows once per employee', () => {
    const shared = { id: 'shared' };
    const rows = [
      { employee: { id: 'e1' }, tasks: [shared] },
      { employee: { id: 'e2' }, tasks: [shared] },
    ];
    expect(deadlineEntriesForView(rows, [], 'all', 'people')).toEqual([shared, shared]);
  });

});
