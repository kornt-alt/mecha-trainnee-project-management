// frontend/src/components/Reports.test.js — ทดสอบตัวกรองรายงาน, การรีเซ็ต, KPI/หมวดหมู่ และการส่งออก CSV
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import Reports from './Reports';
import { useLoad } from '../utils/api';

jest.mock('react-router-dom', () => ({
  Link: ({ children, to, ...rest }) => <a href={to} {...rest}>{children}</a>,
  useNavigate: () => jest.fn(),
}));

jest.mock('../utils/api', () => ({ useLoad: jest.fn() }));
jest.mock('./reports/ExecutiveOverview', () => () => null);

const setInputValue = (el, value) => {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
};

const mockData = {
  projects: [
    { id: 1, name: 'โปรเจกต์วิศวกรรม', managerId: 10, status: 'in_progress', startDate: '2026-11-01', dueDate: '2026-11-30', plannedBudget: 1000 },
    { id: 2, name: 'โปรเจกต์การตลาด', managerId: 20, status: 'done', startDate: '2026-12-01', dueDate: '2026-12-31', plannedBudget: 2000 },
  ],
  tasks: [
    { id: 101, projectId: 1, assigneeId: 10, title: 'งาน A', category: 'พัฒนา', status: 'completed', dueDate: '2026-11-15' },
    { id: 201, projectId: 2, assigneeId: 20, title: 'งาน B', category: 'การตลาด', status: 'in_progress', dueDate: '2026-12-10' },
  ],
  projectCosts: [{ projectId: 1, month: '2026-11', amount: 400 }],
  peopleInView: [
    { id: 10, name: 'สมชาย', departmentId: 'MECH' },
    { id: 20, name: 'สมหญิง', departmentId: 'SALE' },
  ],
};

describe('Reports', () => {
  let container;
  let root;

  beforeEach(() => {
    useLoad.mockImplementation((url) => ({ data: url === '/projects' ? mockData.projects : url === '/tasks' ? mockData.tasks : url === '/employees' ? mockData.peopleInView : [], loading: false, error: null }));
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

  it('กรองตามวันที่ โปรเจกต์ และรีเซ็ตตัวกรองกลับมาครบ', () => {
    act(() => {
      root.render(<Reports />);
    });
    expect(container.textContent).toContain('เสร็จ 1 จาก 2 โปรเจกต์');
    expect(container.textContent).toContain('พัฒนา');
    expect(container.textContent).toContain('การตลาด');

    const projectSelect = container.querySelector('select[aria-label="กรองตามโปรเจกต์"]');
    act(() => {
      setInputValue(projectSelect, '1');
    });
    expect(container.textContent).toContain('เสร็จ 0 จาก 1 โปรเจกต์');
    expect(container.textContent).toContain('พัฒนา1 งาน100% ของทั้งหมด');
    expect(container.textContent).not.toContain('การตลาด1 งาน');

    const resetBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'ล้างตัวกรอง');
    act(() => {
      resetBtn.click();
    });
    expect(container.textContent).toContain('เสร็จ 1 จาก 2 โปรเจกต์');
  });

  it('แสดงข้อความแจ้งเตือนเมื่อช่วงวันที่ไม่ถูกต้องและแสดง empty state เมื่อไม่พบงาน', () => {
    act(() => {
      root.render(<Reports />);
    });
    const startInput = container.querySelector('input[aria-label="ตั้งแต่วันที่"]');
    const endInput = container.querySelector('input[aria-label="ถึงวันที่"]');
    act(() => {
      setInputValue(startInput, '2026-12-15');
      setInputValue(endInput, '2026-11-01');
    });
    expect(container.textContent).toContain('วันที่เริ่มต้นต้องไม่มากกว่าวันที่สิ้นสุด');
    expect(container.textContent).toContain('ไม่พบงานที่ตรงกับตัวกรอง');
  });

  it('ส่งออก CSV ด้วยข้อมูลที่กรองแล้ว', () => {
    const createObjectURL = jest.fn(() => 'blob:mock-url');
    const revokeObjectURL = jest.fn();
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    act(() => {
      root.render(<Reports />);
    });
    const exportBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'ส่งออก CSV');
    act(() => {
      exportBtn.click();
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');

    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });
});
