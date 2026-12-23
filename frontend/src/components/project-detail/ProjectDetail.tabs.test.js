// Verifies workspace tab semantics and keyboard activation through ProjectDetail.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import ProjectDetail from './ProjectDetail';
import { useLoginSession } from '../../utils/session';

jest.mock('../../utils/session', () => ({ useLoginSession: jest.fn() }));

let mockQuery = '';
let mockNavigate;
let mockProjectTasksProps;

jest.mock('react-router-dom', () => ({
  Link: ({ to, children }) => <a href={to}>{children}</a>,
  useParams: () => ({ projectId: '1' }),
  useLocation: () => ({ pathname: '/projects/1' }),
  useNavigate: () => mockNavigate,
  useSearchParams: () => [new URLSearchParams(mockQuery)],
}));

const mockProjects = [{ id: 1, name: 'Example project', status: 'in_progress' }];
const mockTasks = [
  { id: 'task-1', projectId: 1, title: 'Task one' },
  { id: 'task-2', projectId: 2, title: 'Other project task' },
];
const mockEmpty = [];
const mockTaskWork = {};
const mockAddTaskWorkEntry = jest.fn();
const mockAccess = { roleIn: () => '', canManage: () => false };

jest.mock('../../context/MockDataContext', () => ({
  useMockData: () => ({
    projects: mockProjects,
    tasks: mockTasks,
    deliverables: mockEmpty,
    activity: mockEmpty,
    projectCosts: mockEmpty,
    actorId: 'emp-1',
    taskWork: mockTaskWork,
    addTaskWorkEntry: mockAddTaskWorkEntry,
    access: mockAccess,
  }),
}));

jest.mock('../../utils/session', () => ({ useLoginSession: () => ({ employeeId: 'emp-001', user: { userid: 'emp-001', role: 'ADMIN' } }) }));
jest.mock('../../utils/api', () => ({
  api: { post: jest.fn(), patch: jest.fn(), del: jest.fn() },
  useLoad: (url) => ({
    data: url === '/projects/1' ? { id: 1, name: 'Example project', status: 'in_progress', managerId: 'emp-001' } : [],
    loading: false, error: null, reload: jest.fn(),
  }),
}));

jest.mock('./ProjectHeader', () => () => null);
jest.mock('./ProjectOverview', () => () => null);
jest.mock('./ProjectTasks', () => (props) => { mockProjectTasksProps = props; return null; });
jest.mock('./ProjectBoard', () => () => null);
jest.mock('./ProjectTeam', () => () => null);
jest.mock('./ProjectDeliverables', () => () => null);
jest.mock('./ProjectTimeline', () => () => null);
jest.mock('./ProjectActivity', () => () => null);
jest.mock('../../services/workflowApi', () => ({ getProject: jest.fn(() => Promise.resolve(mockProjects[0])), listProjectTasks: jest.fn(() => Promise.resolve(mockTasks)), listAssignableEmployees: jest.fn(() => Promise.resolve([])), listTasksForReview: jest.fn(() => Promise.resolve([])), listMyTasks: jest.fn(() => Promise.resolve([])), createTask: jest.fn(), submitTask: jest.fn(), reviewTask: jest.fn() }));

let container;
let root;
let previousActEnvironment;

beforeEach(() => {
  mockQuery = '';
  mockNavigate = jest.fn((to) => {
    if (to && typeof to === 'object' && 'search' in to) {
      mockQuery = String(to.search || '').replace(/^\?/, '');
    }
  });
  mockProjectTasksProps = null;
  useLoginSession.mockReturnValue(null);
  previousActEnvironment = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  act(() => root.render(<ProjectDetail />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
});

const tabs = () => Array.from(container.querySelectorAll('[role="tab"]'));
const panelFor = (tab) => document.getElementById(tab.getAttribute('aria-controls'));

function expectSelected(index) {
  expect(tabs().map((tab) => tab.tabIndex)).toEqual(tabs().map((_, i) => i === index ? 0 : -1));
  tabs().forEach((tab, i) => {
    expect(tab.getAttribute('aria-selected')).toBe(String(i === index));
    expect(panelFor(tab).hidden).toBe(i !== index);
  });
}

test('gives all tabs stable unique IDs and matching labeled panels through click activation', () => {
  const allTabs = tabs();
  const ids = allTabs.map((tab) => tab.id);
  const panelIds = allTabs.map((tab) => tab.getAttribute('aria-controls'));
  expect(allTabs).toHaveLength(7);
  expect(ids.every(Boolean)).toBe(true);
  expect(new Set(ids).size).toBe(7);
  expect(new Set(panelIds).size).toBe(7);
  allTabs.forEach((tab) => {
    const panel = panelFor(tab);
    expect(panel.getAttribute('role')).toBe('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
  });
  expectSelected(0);
  act(() => allTabs[3].click());
  expectSelected(3);
  expect(tabs().map((tab) => tab.id)).toEqual(ids);
  expect(tabs().map((tab) => tab.getAttribute('aria-controls'))).toEqual(panelIds);
});

test('moves focus and selection with arrow keys, Home, and End, including wraparound', () => {
  tabs()[0].focus();
  const steps = [
    ['ArrowLeft', 6], ['ArrowRight', 0], ['ArrowRight', 1], ['ArrowLeft', 0],
    ['End', 6], ['Home', 0],
  ];

  steps.forEach(([key, index]) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    act(() => document.activeElement.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(tabs()[index]);
    expectSelected(index);
  });

  const outside = container.querySelector('.project-detail-breadcrumb a');
  outside.focus();
  const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
  act(() => outside.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(outside);
  expectSelected(0);
});

test('opens a task from a valid project query parameter and removes the parameter', () => {
  mockQuery = 'taskId=task-1';
  act(() => root.render(<ProjectDetail />));
  expectSelected(1);
  expect(mockProjectTasksProps.selectedTaskId).toBe('task-1');
  expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/projects/1', search: '' }, { replace: true, state: null });
});

test.each(['taskId=missing', 'taskId=task-2', ''])('does not open an invalid, cross-project, or missing task query: %s', (query) => {
  mockQuery = query;
  act(() => root.render(<ProjectDetail />));
  expectSelected(0);
  expect(mockProjectTasksProps).toBeNull();
  if (query) expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/projects/1', search: '' }, { replace: true, state: null });
  else expect(mockNavigate).not.toHaveBeenCalled();
});

test('authenticated project detail does not render mock project data', () => {
  useLoginSession.mockReturnValue({ token: 'session-token', employeeId: 'emp-1', role: 'USER' });
  act(() => root.render(<ProjectDetail />));
  expect(container.textContent).not.toContain('ยังไม่พร้อมใช้งานในโหมด Backend');
  expect(container.textContent).not.toContain('Example project');
  expect(mockProjectTasksProps).toBeNull();
});
