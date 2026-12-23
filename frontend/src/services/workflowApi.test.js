// Verifies workflow API calls use authenticated shared client contracts.
import { api } from '../utils/api';
import * as workflowApi from './workflowApi';

jest.mock('../utils/api', () => ({ api: { get: jest.fn(), post: jest.fn() } }));

beforeEach(() => jest.clearAllMocks());

test('uses the established project, employee, and task workflow routes', async () => {
  api.get.mockResolvedValue([]); api.post.mockResolvedValue({ id: 3 });
  await workflowApi.listProjects();
  await workflowApi.createProject({ name: 'Project' });
  await workflowApi.createTask(3, { title: 'Task', assigneeId: 'emp-2' });
  await workflowApi.listAssignableEmployees();
  await workflowApi.listMyTasks();
  await workflowApi.submitTask(4, 'Work submitted');
  await workflowApi.listTasksForReview();
  await workflowApi.reviewTask(4, 'approve', '');
  expect(api.get.mock.calls.map(([path]) => path)).toEqual(['/projects', '/tasks/assignees', '/tasks/mine', '/tasks/review']);
  expect(api.post.mock.calls).toEqual([
    ['/projects', { name: 'Project' }],
    ['/projects/3/tasks', { title: 'Task', assigneeId: 'emp-2' }],
    ['/tasks/4/submit', { workDescription: 'Work submitted' }],
    ['/tasks/4/review', { action: 'approve', reason: '' }],
  ]);
});

test('loads authenticated project detail data from the established routes', async () => {
  api.get.mockResolvedValue({});
  await workflowApi.getProject(7);
  await workflowApi.listProjectTasks(7);
  expect(api.get.mock.calls).toEqual([['/projects/7'], ['/projects/7/tasks']]);
});

test('propagates a revision correlation ID without changing the request body', async () => {
  api.post.mockResolvedValue({ id: 5, status: 'in_progress' });
  await workflowApi.reviewTask(5, 'request_revision', 'Please revise', 'revision-test-id');
  expect(api.post).toHaveBeenCalledWith(
    '/tasks/5/review',
    { action: 'request_revision', reason: 'Please revise' },
    { headers: { 'X-Correlation-ID': 'revision-test-id' } },
  );
});
