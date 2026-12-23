import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import MyWork from './MyWork';
import { DATE_PREFERENCE_STORAGE_KEY } from '../../utils/datePreferences';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));

const task = { id: 1, projectId: 2, title: 'ตรวจงาน', projectName: 'โปรเจกต์', assigneeId: 'emp-a', status: 'in_progress', dueDate: '2026-12-14' };

test('renders dashboard due dates using the signed-in employee display preference', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.sessionStorage.setItem('mecha.session', JSON.stringify({ employeeId: 'emp-a' }));
  window.localStorage.setItem(DATE_PREFERENCE_STORAGE_KEY, JSON.stringify({ 'emp-a': { dateFormat: 'numeric' } }));
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    act(() => root.render(<MyWork tasks={[task]} actorId="emp-a" />));
    expect(container.textContent).toContain('14/12/2569');
    expect(container.textContent).not.toContain('14 ธ.ค. 2569');
  } finally {
    act(() => root.unmount());
    window.sessionStorage.clear();
    window.localStorage.removeItem(DATE_PREFERENCE_STORAGE_KEY);
    delete window.IS_REACT_ACT_ENVIRONMENT;
  }
});
