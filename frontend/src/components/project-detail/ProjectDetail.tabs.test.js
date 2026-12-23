// Verifies workspace tab semantics and keyboard activation through ProjectDetail.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import ProjectDetail from './ProjectDetail';

jest.mock('react-router-dom', () => ({
  Link: ({ to, children }) => <a href={to}>{children}</a>,
  useParams: () => ({ projectId: '1' }),
  useLocation: () => ({ pathname: '/projects/1' }),
  useNavigate: () => jest.fn(),
}));

jest.mock('../../context/MockDataContext', () => ({
  useMockData: () => ({
    projects: [{ id: 1, name: 'Example project', status: 'in_progress' }],
    tasks: [], deliverables: [], activity: [], projectCosts: [],
    access: { roleIn: () => '', canManage: () => false },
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
jest.mock('./ProjectTasks', () => () => null);
jest.mock('./ProjectBoard', () => () => null);
jest.mock('./ProjectTeam', () => () => null);
jest.mock('./ProjectDeliverables', () => () => null);
jest.mock('./ProjectTimeline', () => () => null);
jest.mock('./ProjectActivity', () => () => null);

let container;
let root;
let previousActEnvironment;

beforeEach(() => {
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
