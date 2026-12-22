// API client for the persisted project and task workflow.
import { api } from '../utils/api';

export const listProjects = () => api.get('/projects');
export const createProject = (values) => api.post('/projects', values);
export const createTask = (projectId, values) => api.post(`/projects/${encodeURIComponent(projectId)}/tasks`, values);
export const listAssignableEmployees = () => api.get('/tasks/assignees');
export const listMyTasks = () => api.get('/tasks/mine');
export const submitTask = (taskId, workDescription) => api.post(`/tasks/${encodeURIComponent(taskId)}/submit`, { workDescription });
export const listTasksForReview = () => api.get('/tasks/review');
export const reviewTask = (taskId, action, reason, correlationId) => {
  const path = `/tasks/${encodeURIComponent(taskId)}/review`;
  const body = { action, reason };
  return correlationId
    ? api.post(path, body, { headers: { 'X-Correlation-ID': correlationId } })
    : api.post(path, body);
};
export const getProject = (projectId) => api.get(`/projects/${encodeURIComponent(projectId)}`);
export const listProjectTasks = (projectId) => api.get(`/projects/${encodeURIComponent(projectId)}/tasks`);
