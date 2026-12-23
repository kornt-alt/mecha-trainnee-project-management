// Verifies Section/Team membership validation at MockDataContext mutations.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataProvider, useMockData } from './MockDataContext';

window.IS_REACT_ACT_ENVIRONMENT = true;

let api;
function Probe() {
  api = useMockData();
  return <output data-testid="snapshot">{JSON.stringify({ employees: api.employees, teams: api.teams })}</output>;
}
const valid = (overrides = {}) => ({
  id: 'emp-090', name: 'New User', role: 'USER', email: '', position: '',
  sectionIds: ['dept-1'], departmentId: 'dept-1', teamIds: ['team-001'], password: 'secret1', ...overrides,
});

describe('MockDataContext Section/Team consistency', () => {
  let container;
  let root;
  beforeEach(() => {
    window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-008' }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<MockDataProvider><Probe /></MockDataProvider>));
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.sessionStorage.clear();
  });
  const snapshot = () => JSON.parse(container.querySelector('[data-testid="snapshot"]').textContent);

  test('valid parent Section and Team combinations pass for creation and update', () => {
    let created;
    act(() => { created = api.createUser(valid()); });
    expect(created.error).toBeUndefined();
    expect(snapshot().teams.find((team) => team.id === 'team-001').memberEmployeeIds).toContain('emp-090');

    let updated;
    act(() => { updated = api.updateUser('emp-009', { sectionIds: ['dept-1'], departmentId: 'dept-1', teamIds: ['team-001'] }); });
    expect(updated.error).toBeUndefined();
    expect(snapshot().teams.find((team) => team.id === 'team-001').memberEmployeeIds).toContain('emp-009');
  });

  test('rejects a Team whose parent Section is absent on create without partial updates', () => {
    const before = snapshot();
    let result;
    act(() => { result = api.createUser(valid({ sectionIds: ['dept-2'], departmentId: 'dept-2' })); });
    expect(result.error).toBe('Section ของทีมที่เลือกต้องอยู่ในสังกัดที่เลือก');
    expect(snapshot()).toEqual(before);
  });

  test('rejects a Team whose parent Section is absent on update without partial updates', () => {
    const before = snapshot();
    let result;
    act(() => { result = api.updateUser('emp-009', { name: 'Changed', sectionIds: ['dept-2'], departmentId: 'dept-2', teamIds: ['team-001'] }); });
    expect(result.error).toBe('Section ของทีมที่เลือกต้องอยู่ในสังกัดที่เลือก');
    expect(snapshot()).toEqual(before);
  });


  test('deactivation and repeated reactivation preserve employee and historical relationships', () => {
    const employeeId = 'emp-002';
    const assignedTasks = api.tasks.filter((task) => String(task.assigneeId) === employeeId).map(({ id, assigneeId }) => ({ id, assigneeId }));
    const assignedTaskIds = assignedTasks.map((task) => task.id);
    const memberProjectIds = api.projects.filter((project) => (project.teamMemberIds || []).map(String).includes(employeeId)).map((project) => project.id);
    const teamIds = api.teams.filter((team) => (team.memberEmployeeIds || []).map(String).includes(employeeId)).map((team) => team.id);
    expect(assignedTaskIds.length).toBeGreaterThan(0);

    const updateUser = api.updateUser;
    for (const isActive of [false, true, false, true]) {
      let result;
      act(() => { result = updateUser(employeeId, { isActive }); });
      expect(result.error).toBeUndefined();
      const state = snapshot();
      expect(state.employees.find((employee) => employee.id === employeeId).isActive).toBe(isActive);
      expect(state.teams.filter((team) => teamIds.includes(team.id)).every((team) => team.memberEmployeeIds.map(String).includes(employeeId))).toBe(true);
      expect(api.projects.filter((project) => memberProjectIds.includes(project.id)).every((project) => project.teamMemberIds.map(String).includes(employeeId))).toBe(true);
      expect(api.tasks.filter((task) => assignedTaskIds.includes(task.id)).map(({ id, assigneeId }) => ({ id, assigneeId }))).toEqual(assignedTasks);
      expect(api.peopleInView.map((person) => person.id).includes(employeeId)).toBe(isActive);
    }
    expect(api.teams.flatMap((team) => team.memberEmployeeIds).filter((id) => String(id) === employeeId)).toHaveLength(teamIds.length);
  });

  test('preserves existing validation rules and rejects unknown Teams', () => {
    expect(api.createUser(valid({ name: ' ' })).error).toBe('ชื่อห้ามว่าง');
    expect(api.createUser(valid({ teamIds: ['missing-team'] })).error).toBe('ไม่พบทีมที่เลือก');
  });
});
