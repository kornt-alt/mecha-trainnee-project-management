// Verifies Dashboard workload metrics use only employees eligible for workload.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import EmployeeWorkloadChart from './EmployeeWorkloadChart';
import { useMockData } from '../../context/MockDataContext';

jest.mock('react-router-dom', () => ({ Link: ({ children, to }) => <a href={to}>{children}</a> }));
jest.mock('../../context/MockDataContext', () => ({ useMockData: jest.fn() }));
jest.mock('../Workload', () => ({ WorkloadLevelBadge: ({ level }) => <span>{level}</span> }));
jest.mock('../../utils/useLocalDay', () => () => new Date(2026, 10, 21));

test('does not display inactive employees or include them in workload summary rows', () => {
  useMockData.mockReturnValue({
    peopleInView: [{ id: 'active', name: 'Active Employee' }],
    tasks: [
      { id: 'active-task', assigneeId: 'active', status: 'in_progress', size: 'medium', dueDate: '2026-12-31' },
      { id: 'inactive-task', assigneeId: 'inactive', status: 'in_progress', size: 'large', dueDate: '2026-12-31' },
    ],
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    act(() => root.render(<EmployeeWorkloadChart />));
    expect(container.textContent).toContain('Active Employee');
    expect(container.textContent).not.toContain('Inactive Employee');
    expect(container.textContent).not.toContain('8 แต้ม');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
