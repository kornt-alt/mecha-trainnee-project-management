// frontend/src/components/reports/ExecutiveOverview.test.js — ทดสอบการรับ props ที่กรองแล้วและการ fallback ไปยัง MockDataContext
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import ExecutiveOverview from './ExecutiveOverview';
import { useMockData } from '../../context/MockDataContext';

jest.mock('react-router-dom', () => ({
  Link: ({ children, to, ...rest }) => <a href={to} {...rest}>{children}</a>,
  useNavigate: () => jest.fn(),
}));

jest.mock('../../context/MockDataContext', () => ({
  useMockData: jest.fn(),
}));

const contextData = {
  projects: [
    { id: 1, name: 'โปรเจกต์บริบท', status: 'in_progress', startDate: '2026-11-01', dueDate: '2026-12-31', plannedBudget: 1000 },
    { id: 2, name: 'โปรเจกต์อื่น', status: 'in_progress', startDate: '2026-11-01', dueDate: '2026-12-31', plannedBudget: 2000 },
  ],
  tasks: [
    { id: 11, projectId: 1, title: 'งาน 1', status: 'in_progress', priority: 'medium', dueDate: '2026-12-20' },
    { id: 22, projectId: 2, title: 'งาน 2', status: 'completed', priority: 'medium', dueDate: '2026-12-20' },
  ],
  projectCosts: [{ projectId: 1, month: '2026-11', amount: 500 }],
  peopleInView: [{ id: 101, name: 'สมชาย' }],
};

describe('ExecutiveOverview', () => {
  let container;
  let root;

  beforeEach(() => {
    useMockData.mockReturnValue(contextData);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('ใช้ข้อมูลจาก MockDataContext เมื่อไม่ได้ส่ง props (backward compatibility)', () => {
    act(() => {
      root.render(<ExecutiveOverview />);
    });
    expect(container.textContent).toContain('จากทั้งหมด 2 โปรเจกต์');
    expect(container.textContent).toContain('โปรเจกต์บริบท');
    expect(container.textContent).toContain('โปรเจกต์อื่น');
  });

  it('ใช้ข้อมูลที่กรองแล้วจาก props สำหรับการคำนวณและการแสดงผลทั้งหมด', () => {
    const filteredProjects = [contextData.projects[0]];
    const filteredTasks = [contextData.tasks[0]];
    act(() => {
      root.render(
        <ExecutiveOverview projects={filteredProjects} tasks={filteredTasks} employees={contextData.peopleInView} />,
      );
    });
    expect(container.textContent).toContain('จากทั้งหมด 1 โปรเจกต์');
    expect(container.textContent).toContain('โปรเจกต์บริบท');
    expect(container.textContent).not.toContain('โปรเจกต์อื่น');
    expect(container.textContent).toContain('500 / 1,000 บาท');
  });

  it('excludes inactive assignee workload when using the active eligible employee list', () => {
    useMockData.mockReturnValue({
      ...contextData,
      tasks: [{ id: 'open-inactive-task', projectId: 1, title: 'Inactive workload', status: 'in_progress', assigneeId: 'inactive', size: 'large', dueDate: '2026-12-31' }],
      peopleInView: [{ id: 'active', name: 'Active Employee', isActive: true }],
    });
    act(() => root.render(<ExecutiveOverview />));
    expect(container.textContent).toContain('ยังไม่มีสมาชิกงานเกิน');
    expect(container.textContent).not.toContain('Inactive Employee');
  });
});
