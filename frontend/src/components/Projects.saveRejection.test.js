// frontend/src/components/Projects.saveRejection.test.js — H2: a rejected mock save keeps the form open and shows an error.
//
// Drives the real Projects parent with a stubbed ProjectForm that submits on mount, so the onSaved wiring is
// exercised: a { error } from setProjects must keep the form open, avoid navigation, and surface the message.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataContext } from '../context/MockDataContext';
import { api, useLoad } from '../utils/api';
import { useLoginSession } from '../utils/session';
import Projects from './Projects';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: '/projects', state: null, key: 'k1' }),
  Link: ({ children }) => <a>{children}</a>,
  Outlet: () => null,
  NavLink: ({ children }) => <a>{children}</a>,
}));

jest.mock('../utils/api', () => ({
  api: { get: jest.fn(() => Promise.resolve(null)), post: jest.fn(), patch: jest.fn(), del: jest.fn() },
  useLoad: (url) => ({ data: url === '/tasks' ? [] : [{ id: 1, name: 'Project One', visibility: 'public', sectionIds: ['dept-1'], teamMemberIds: ['emp-008'], managerId: 'emp-008', status: 'in_progress' }], error: null, loading: false, reload: jest.fn() }),
}));
jest.mock('../utils/session', () => ({ ...jest.requireActual('../utils/session'), useLoginSession: () => ({ employeeId: 'emp-008', user: { userid: 'emp-008', role: 'ADMIN' } }) }));
  useLoad: jest.fn(() => ({ data: null, error: null, loading: false, reload: jest.fn() })),
}));
jest.mock('../utils/session', () => ({ useLoginSession: jest.fn(() => null) }));

// Ensure the Projects list renders cards so the edit control is available.
jest.mock('react-bootstrap', () => {
  const actual = jest.requireActual('react-bootstrap');
  return { ...actual };
});

const project = { id: 1, name: 'Project One', visibility: 'public', sectionIds: ['dept-1'], teamMemberIds: ['emp-008'], managerId: 'emp-008', status: 'in_progress' };

const makeContext = (setProjects) => ({
  projects: [project],
  setProjects,
  tasks: [],
  deliverables: [],
  actorId: 'emp-008',
  access: {
    canManage: () => true,
    canDeleteProject: () => true,
    canCreateProject: true,
    isAdmin: true,
    roleIn: () => 'Project Owner',
    ownsByScope: () => true,
  },
});

const flush = async () => { await act(async () => { await Promise.resolve(); }); };

beforeEach(() => {
  useLoad.mockReturnValue({ data: null, error: null, loading: false, reload: jest.fn() });
  useLoginSession.mockReturnValue(null);
  api.post.mockReset();
});

test('H2: rejected setProjects keeps the form open, does not navigate, and shows the error', async () => {
  const setProjects = jest.fn();
  const { api } = require('../utils/api');
  api.post.mockRejectedValueOnce(new Error('คุณไม่มีสิทธิ์จัดการโปรเจกต์นี้'));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<MockDataContext.Provider value={makeContext(setProjects)}><Projects /></MockDataContext.Provider>);
  });

  // Open create form via the visible "เพิ่มโปรเจกต์" button (always available in this stub context).
  const createBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent.includes('เพิ่มโปรเจกต์'));
  expect(createBtn).toBeDefined();
  act(() => createBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await flush();

  const form = document.querySelector('form');
  expect(form).not.toBeNull();

  // Fill the required name, then submit. The stubbed setProjects returns an error.
  const nameInput = form.querySelector('input[placeholder*="ระบุชื่อโปรเจกต์"]');
  expect(nameInput).not.toBeNull();
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(nameInput, 'REJECTED-SAVE');
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await flush();

  // Form must stay open (no navigation) and the mutation error must be visible.
  expect(api.post).toHaveBeenCalled();
  expect(document.querySelector('form')).not.toBeNull();
  expect(document.body.textContent).toContain('คุณไม่มีสิทธิ์จัดการโปรเจกต์นี้');
  expect(mockNavigate).not.toHaveBeenCalled();

  act(() => root.unmount());
  container.remove();
});

test('M1: rejected setProjects keeps the delete confirmation open and shows an accessible error', async () => {
  const setProjects = jest.fn();
  const { api } = require('../utils/api');
  api.del.mockRejectedValueOnce(new Error('คุณไม่มีสิทธิ์ลบโปรเจกต์นี้'));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<MockDataContext.Provider value={makeContext(setProjects)}><Projects /></MockDataContext.Provider>);
  });

  // Open delete confirmation via the card's delete button.
  const deleteBtn = Array.from(container.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') || '').startsWith('ลบ '));
  expect(deleteBtn).toBeDefined();
  act(() => deleteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await flush();

  // Click the confirmation button inside the modal.
  const confirmBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'ลบโปรเจกต์');
  expect(confirmBtn).toBeDefined();
  act(() => confirmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await flush();

  expect(api.del).toHaveBeenCalled();
  // Modal must remain open and the rejection must be exposed through role="alert".
  expect(document.body.textContent).toContain('ยืนยันการลบโปรเจกต์');
  const alerts = Array.from(document.querySelectorAll('[role="alert"]'));
  expect(alerts.some((el) => el.textContent.includes('คุณไม่มีสิทธิ์ลบโปรเจกต์นี้'))).toBe(true);

  act(() => root.unmount());
  container.remove();
});

test('M1: successful deletion closes the confirmation modal', async () => {
  const setProjects = jest.fn();
  const { api } = require('../utils/api');
  api.del.mockResolvedValueOnce({});
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<MockDataContext.Provider value={makeContext(setProjects)}><Projects /></MockDataContext.Provider>);
  });

  const deleteBtn = Array.from(container.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') || '').startsWith('ลบ '));
  expect(deleteBtn).toBeDefined();
  act(() => deleteBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await flush();

  const confirmBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'ลบโปรเจกต์');
  act(() => confirmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await flush();

  expect(api.del).toHaveBeenCalled();
  expect(document.body.textContent).not.toContain('ยืนยันการลบโปรเจกต์');

  act(() => root.unmount());
  container.remove();
});

test('authenticated Admin sees create action and posts to the API when the project list is empty', async () => {
  const reload = jest.fn();
  useLoginSession.mockReturnValue({ token: 'admin-jwt', employeeId: 'admin', role: 'ADMIN' });
  useLoad.mockReturnValue({ data: [], error: null, loading: false, reload });
  api.post.mockResolvedValue({ id: 99, name: 'Persisted project', description: '', status: 'planning' });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<MockDataContext.Provider value={makeContext(jest.fn())}><Projects /></MockDataContext.Provider>);
  });

  const createBtn = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('เพิ่มโปรเจกต์'));
  expect(createBtn).toBeDefined();
  act(() => createBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await flush();

  const form = document.querySelector('form');
  const nameInput = form.querySelector('input[placeholder*="ระบุชื่อโปรเจกต์"]');
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(nameInput, 'Persisted project');
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await flush();

  expect(api.post).toHaveBeenCalledWith('/projects', expect.objectContaining({ name: 'Persisted project' }));
  expect(reload).toHaveBeenCalled();
  act(() => root.unmount());
  container.remove();
});

test('authenticated Employee cannot create a project even if mock access allows it', () => {
  useLoginSession.mockReturnValue({ token: 'employee-jwt', employeeId: 'emp-008', role: 'USER' });
  useLoad.mockReturnValue({ data: [], error: null, loading: false, reload: jest.fn() });
  const context = makeContext(jest.fn());
  context.access.canCreateProject = true;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<MockDataContext.Provider value={context}><Projects /></MockDataContext.Provider>);
  });

  expect(Array.from(container.querySelectorAll('button')).some((button) => button.textContent.includes('เพิ่มโปรเจกต์'))).toBe(false);
  act(() => root.unmount());
  container.remove();
});


test('authenticated Projects list renders backend projects absent from mock records', () => {
  useLoginSession.mockReturnValue({ token: 'admin-jwt', employeeId: 'admin', role: 'ADMIN' });
  useLoad.mockReturnValue({
    data: [{ id: 99, name: 'Backend-only project', status: 'planning', visibility: 'private', teamMemberIds: [] }],
    error: null,
    loading: false,
    reload: jest.fn(),
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<MockDataContext.Provider value={makeContext(jest.fn())}><Projects /></MockDataContext.Provider>);
  });

  expect(container.textContent).toContain('Backend-only project');
  expect(container.textContent).toContain('การแก้ไขและลบโปรเจกต์ยังไม่พร้อมใช้งาน');
  act(() => root.unmount());
  container.remove();
});


test('Backend Mode hides Mock projects and keeps the original empty state for an empty API response', () => {
  useLoginSession.mockReturnValue({ token: 'admin-jwt', employeeId: 'admin', role: 'ADMIN' });
  useLoad.mockReturnValue({ data: [], error: null, loading: false, reload: jest.fn() });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<MockDataContext.Provider value={makeContext(jest.fn())}><Projects /></MockDataContext.Provider>));

  expect(container.textContent).toContain('ยังไม่มีโปรเจกต์ในระบบ');
  expect(container.textContent).not.toContain('Project One');
  act(() => root.unmount());
  container.remove();
});

test('Backend Mode API errors show an error and never fall back to Mock projects', () => {
  useLoginSession.mockReturnValue({ token: 'admin-jwt', employeeId: 'admin', role: 'ADMIN' });
  useLoad.mockReturnValue({ data: null, error: 'backend unavailable', loading: false, reload: jest.fn() });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<MockDataContext.Provider value={makeContext(jest.fn())}><Projects /></MockDataContext.Provider>));

  expect(container.textContent).toContain('backend unavailable');
  expect(container.textContent).not.toContain('Project One');
  expect(container.textContent).not.toContain('โหมดข้อมูลจำลอง');
  act(() => root.unmount());
  container.remove();
});

test('switching from Backend Mode to Demo Mode replaces API records with preserved Mock data', () => {
  useLoginSession.mockReturnValue({ token: 'admin-jwt', employeeId: 'admin', role: 'ADMIN' });
  useLoad.mockReturnValue({ data: [{ id: 99, name: 'Private API project', status: 'planning' }], error: null, loading: false, reload: jest.fn() });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const context = makeContext(jest.fn());
  act(() => root.render(<MockDataContext.Provider value={context}><Projects /></MockDataContext.Provider>));
  expect(container.textContent).toContain('Private API project');
  expect(container.textContent).not.toContain('Project One');

  useLoginSession.mockReturnValue(null);
  useLoad.mockReturnValue({ data: [{ id: 99, name: 'Private API project', status: 'planning' }], error: null, loading: false, reload: jest.fn() });
  act(() => root.render(<MockDataContext.Provider value={context}><Projects /></MockDataContext.Provider>));
  expect(container.textContent).toContain('Project One');
  expect(container.textContent).not.toContain('Private API project');
  act(() => root.unmount());
  container.remove();
});
