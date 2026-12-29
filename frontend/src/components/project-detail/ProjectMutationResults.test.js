// Verifies that workspace controls preserve retry state when a mutation is rejected.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataContext } from '../../context/MockDataContext';
import ProjectClosure from './ProjectClosure';
import ProjectDeliverables from './ProjectDeliverables';
import ProjectTeam from './ProjectTeam';

jest.mock('../../data/employeeStore', () => ({
  currentEmployees: () => [
    { id: 'owner', name: 'Owner' },
    { id: 'lead', name: 'Lead' },
    { id: 'candidate', name: 'Candidate' },
  ],
}));

const project = { id: 1, name: 'Test project', managerId: 'owner', teamLeadId: 'lead' };
const deliverable = { id: 'D1', projectId: 1, title: 'Test deliverable', status: 'pending' };
const rejection = { error: 'Project mutation rejected' };
let root;
let container;
let previousActEnvironment;

beforeEach(() => {
  previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
});

function render(component, operations) {
  const context = {
    projects: [project], tasks: [], deliverables: [deliverable], actorId: 'owner',
    access: { canManage: () => true, canEditDeliverables: () => true },
    ...operations,
  };
  act(() => root.render(<MockDataContext.Provider value={context}>{component}</MockDataContext.Provider>));
}

const click = (element) => act(() => element.click());
const dialog = () => document.querySelector('[role="dialog"]');
const confirm = () => click(dialog().querySelector('.modal-footer .btn-primary'));
const alert = () => document.querySelector('[role="alert"]')?.textContent;

function change(element, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set;
  act(() => {
    setter.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}

test('closure keeps the confirmation open on rejection and closes it after a successful retry', () => {
  const updateProject = jest.fn().mockReturnValueOnce(rejection).mockReturnValue(project);
  render(<ProjectClosure projectId={1} tasks={[{ status: 'completed' }]} deliverables={[]} />, { updateProject });
  click(container.querySelector('.workspace-closure-actions button'));
  confirm();
  expect(alert()).toContain(rejection.error);
  confirm();
  expect(dialog()).toBeNull();
  expect(updateProject).toHaveBeenCalledTimes(2);
});

test('adding a team member preserves the selection on rejection and clears it on success', () => {
  const addProjectMember = jest.fn().mockReturnValueOnce(rejection).mockReturnValue(project);
  render(<ProjectTeam projectId={1} />, { addProjectMember });
  const select = container.querySelector('#workspace-member-select');
  const add = container.querySelector('.workspace-side-form button');
  change(select, 'candidate');
  click(add);
  expect(alert()).toContain(rejection.error);
  expect(select.value).toBe('candidate');
  click(add);
  expect(alert()).toBeUndefined();
  expect(select.value).toBe('');
});

test('a team lead rejection keeps the reason available for a successful retry', () => {
  const assignTeamLeader = jest.fn().mockReturnValueOnce(rejection).mockReturnValue(project);
  render(<ProjectTeam projectId={1} />, { assignTeamLeader });
  change(container.querySelector('.workspace-team-heading select'), 'candidate');
  const reason = dialog().querySelector('input');
  change(reason, 'New project lead');
  confirm();
  expect(alert()).toContain(rejection.error);
  expect(reason.value).toBe('New project lead');
  confirm();
  expect(dialog()).toBeNull();
  expect(assignTeamLeader).toHaveBeenLastCalledWith(1, 'candidate', 'New project lead');
});

test('creating a deliverable retains its title on rejection and clears it on success', async () => {
  const createDeliverable = jest.fn().mockReturnValueOnce(rejection).mockReturnValue(deliverable);
  render(<ProjectDeliverables projectId={1} />, { createDeliverable });
  const input = container.querySelector('#deliverable-quick-title');
  const add = container.querySelector('.workspace-side-form button');
  change(input, 'New deliverable');
  await act(async () => add.click());
  expect(alert()).toContain(rejection.error);
  expect(input.value).toBe('New deliverable');
  await act(async () => add.click());
  expect(alert()).toBeUndefined();
  expect(input.value).toBe('');
});

test('updating a deliverable shows rejection and clears the error on success', () => {
  const updateDeliverable = jest.fn().mockReturnValueOnce(rejection).mockReturnValue(deliverable);
  render(<ProjectDeliverables projectId={1} />, { updateDeliverable });
  const toggle = container.querySelector('.workspace-deliverable-row button');
  click(toggle);
  expect(alert()).toContain(rejection.error);
  click(toggle);
  expect(alert()).toBeUndefined();
  expect(updateDeliverable).toHaveBeenCalledTimes(2);
});
