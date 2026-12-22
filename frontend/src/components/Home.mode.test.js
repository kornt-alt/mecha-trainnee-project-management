// Ensures authenticated Home never exposes mock dashboard records.
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import Home from './Home';
import { useLoginSession } from '../utils/session';

jest.mock('../utils/session', () => ({ useLoginSession: jest.fn() }));
jest.mock('../utils/api', () => ({ useLoad: () => ({ data: null, error: null, loading: false }) }));
jest.mock('../context/MockDataContext', () => ({ useMockData: () => ({ projects: [{ id: 1, name: 'Mock-only project' }], tasks: [], actorId: 'emp-1', projectCosts: [] }) }));
jest.mock('../data/employeeStore', () => ({ currentEmployees: () => [] }));
jest.mock('./dashboard/MyWork', () => () => null);
jest.mock('./dashboard/SummaryCards', () => () => <div>Mock summary card</div>);
jest.mock('./DonutChart/DonutChart', () => () => null);
jest.mock('./dashboard/EmployeeWorkloadChart', () => () => null);
jest.mock('./BudgetBarChart/BudgetBarChart', () => () => null);
jest.mock('./dashboard/ProjectCategoryTreemap', () => () => null);

test('authenticated Home explains the unavailable backend dashboard without rendering mock data', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  window.IS_REACT_ACT_ENVIRONMENT = true;
  useLoginSession.mockReturnValue({ token: 'session-token', employeeId: 'emp-1', role: 'USER' });
  try {
    act(() => root.render(<Home />));
    expect(container.textContent).toContain('ยังไม่พร้อมใช้งานในโหมด Backend');
    expect(container.textContent).not.toContain('Mock-only project');
    expect(container.textContent).not.toContain('Mock summary card');
  } finally {
    act(() => root.unmount());
  }
});
