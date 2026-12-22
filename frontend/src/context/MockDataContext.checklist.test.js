// Exercises grouped checklist writes through the Project Workspace task provider.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataProvider, useMockData } from './MockDataContext';
import { checklistProgressPercent } from '../utils/projectTrackingUtils';

const groups = [{ id: 'dev', title: 'Development' }, { id: 'test', title: 'Testing' }];
const item = {
  id: 'existing', title: 'Implement feature', completed: false, ownerId: 'emp-008',
  createdBy: 'emp-008', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z',
};
let context;
let root;

function Probe() {
  context = useMockData();
  return null;
}

beforeEach(() => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const token = `header.${window.btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')}.signature`;
  sessionStorage.setItem('mecha.session', JSON.stringify({ token, user: { userid: 'emp-008', role: 'ADMIN' }, employeeId: 'emp-008', role: 'ADMIN' }));
  root = createRoot(document.createElement('div'));
  act(() => root.render(<MockDataProvider><Probe /></MockDataProvider>));
});

afterEach(() => {
  act(() => root.unmount());
  sessionStorage.removeItem('mecha.session');
});

function create(values) {
  let task;
  act(() => {
    task = context.createTask({
      projectId: 1, title: 'Checklist regression', assigneeId: 'emp-008',
      reviewerId: 'emp-008', dueDate: '2026-12-20', checklist: [item], ...values,
    });
  });
  return task;
}

function update(task, patch) {
  let result;
  act(() => { result = context.updateTask(task.id, patch, { type: 'checklist_updated' }); });
  return result;
}

test('legacy and template-style items remain ungrouped and preserve their metadata', () => {
  const task = create();
  expect(task.checklist).toEqual([item]);
  const grouped = update(task, { checklistGroups: groups });
  expect(grouped.checklist).toEqual([item]);
  expect(grouped.checklistGroups).toEqual(groups);
  expect(grouped.status).toBe('not_started');
});

test('supports multiple groups, empty groups, and automatic checklist status transitions', () => {
  const groupedItem = { ...item, groupId: 'dev' };
  const general = { ...item, id: 'general' };
  const task = create({ checklistGroups: groups, checklist: [groupedItem, general] });
  expect(task.checklistGroups).toEqual(groups);
  expect(task.checklist).toEqual([groupedItem, general]);
  const completed = { ...groupedItem, completed: true };
  const active = update(task, { checklist: [completed, general] });
  expect(active.status).toBe('in_progress');
  expect(checklistProgressPercent(active.checklist)).toBe(50);
  expect(update(active, { checklist: [groupedItem, general] }).status).toBe('not_started');
});

test('rejects unknown references and invalid group definitions on create and update', () => {
  expect(create({ checklist: [{ ...item, groupId: 'missing' }] })).toBeNull();
  expect(create({ checklistGroups: [...groups, groups[0]] })).toBeNull();
  expect(create({ checklistGroups: [{ id: 'dev', title: ' ' }] })).toBeNull();
  const task = create({ checklistGroups: groups });
  expect(update(task, { checklist: [{ ...item, groupId: 'missing' }] })).toBeNull();
});

test('removing a group ungroups its items without changing metadata or progress', () => {
  const completed = { ...item, completed: true };
  const task = create({ checklistGroups: groups, checklist: [{ ...completed, groupId: 'dev' }] });
  expect(update(task, { checklistGroups: [groups[1]], checklist: [] })).toBeNull();
  expect(update(task, { checklistGroups: [groups[1]], checklist: [{ ...completed, groupId: 'test' }] })).toBeNull();
  const ungrouped = update(task, { checklistGroups: [groups[1]] });
  expect(ungrouped.checklist).toEqual([completed]);
  expect(ungrouped.checklistGroups).toEqual([groups[1]]);
  expect(ungrouped.status).toBe(task.status);
  expect(checklistProgressPercent(ungrouped.checklist)).toBe(100);
});
