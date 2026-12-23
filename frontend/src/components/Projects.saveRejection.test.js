// frontend/src/components/Projects.saveRejection.test.js — H2: a rejected mock save keeps the form open and shows an error.
//
// Drives the real Projects parent with a stubbed ProjectForm that submits on mount, so the onSaved wiring is
// exercised: a { error } from setProjects must keep the form open, avoid navigation, and surface the message.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataContext } from '../context/MockDataContext';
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