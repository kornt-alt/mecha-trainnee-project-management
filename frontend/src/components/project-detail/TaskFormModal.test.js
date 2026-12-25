// Covers due-date initialization for existing tasks, including legacy blank dates.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataContext } from '../../context/MockDataContext';
import TaskFormModal from './TaskFormModal';

test.each(['2026-12-23', '', null, undefined])('preserves a saved due date of %s on edit', (dueDate) => {
  const project = { id: 1, dueDate: '2026-12-15', managerId: 'owner' };
  const container = document.createElement('div');
  const root = createRoot(container);
  window.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    act(() => root.render(
      <MockDataContext.Provider value={{ projects: [project], actorId: 'owner', labels: [], access: {} }}>
        <TaskFormModal project={project} task={{ id: 1, dueDate }} onClose={() => {}} />
      </MockDataContext.Provider>,
    ));
    expect(document.getElementById('workspace-task-due').value).toBe(dueDate ?? '');
  } finally {
    act(() => root.unmount());
    delete window.IS_REACT_ACT_ENVIRONMENT;
  }
});
