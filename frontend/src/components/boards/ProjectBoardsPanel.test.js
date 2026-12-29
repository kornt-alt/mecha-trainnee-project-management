// frontend/src/components/boards/ProjectBoardsPanel.test.js — ทดสอบการสร้างบอร์ดผ่าน CreateBoardModal และเปิดตรงไปยัง Canvas จาก Project Workspace
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import ProjectBoardsPanel from './ProjectBoardsPanel';
import { useMockData } from '../../context/MockDataContext';
import { BOARD_STORAGE_KEY, loadBoards } from '../../utils/boardStore';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  Link: ({ children, to, state, ...rest }) => (
    <a href={to} data-state={JSON.stringify(state || null)} {...rest}>{children}</a>
  ),
  useNavigate: () => mockNavigate,
}));

jest.mock('../../context/MockDataContext', () => ({
  useMockData: jest.fn(),
}));

const setInputValue = (el, value) => {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
};

describe('ProjectBoardsPanel', () => {
  let container;
  let root;

  beforeEach(() => {
    localStorage.removeItem(BOARD_STORAGE_KEY);
    mockNavigate.mockReset();
    useMockData.mockReturnValue({
      actorId: 'emp-001',
      projects: [{ id: 7, name: 'โปรเจกต์ทดสอบ' }],
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    localStorage.removeItem(BOARD_STORAGE_KEY);
  });

  it('เปิด modal ตั้งค่าชื่อและการมองเห็น แล้วสร้างบอร์ดผูกโปรเจกต์และเปิด Canvas ทันที', async () => {
    act(() => {
      root.render(<ProjectBoardsPanel projectId={7} />);
    });

    const createBtn = container.querySelector('[data-testid="project-boards-create"]');
    act(() => {
      createBtn.click();
    });

    const modal = container.querySelector('[data-testid="boards-create-modal"]');
    expect(modal).not.toBeNull();
    expect(container.querySelector('[data-testid="boards-create-project-locked"]').textContent).toContain('โปรเจกต์ทดสอบ');

    const titleInput = container.querySelector('[data-testid="boards-create-title"]');
    const visibilitySelect = container.querySelector('[data-testid="boards-create-visibility"]');
    const form = modal.querySelector('form');

    act(() => {
      setInputValue(titleInput, 'Sprint Board');
      setInputValue(visibilitySelect, 'public');
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const saved = loadBoards();
    expect(saved).toHaveLength(1);
    expect(saved[0].title).toBe('Sprint Board');
    expect(saved[0].visibility).toBe('public');
    expect(saved[0].projectId).toBe('7');
    expect(saved[0].ownerId).toBe('emp-001');
    expect(mockNavigate).toHaveBeenCalledWith(
      `/boards/${saved[0].id}`,
      expect.objectContaining({
        state: expect.objectContaining({
          boardOrigin: expect.objectContaining({
            kind: 'project',
            projectId: '7',
            from: '/projects/7',
          }),
        }),
      }),
    );
  });

  it('แสดงจำนวนบอร์ด ป้ายการมองเห็น ปุ่มแก้ไข และลิงก์ตรงไปยัง Canvas ของบอร์ดนั้น', () => {
    localStorage.setItem(
      BOARD_STORAGE_KEY,
      JSON.stringify([{ id: 'b-42', title: 'Architecture', projectId: '7', ownerId: 'emp-001', visibility: 'private' }]),
    );

    act(() => {
      root.render(<ProjectBoardsPanel projectId={7} />);
    });

    expect(container.querySelector('[data-testid="project-boards-count"]').textContent).toBe('1');
    const link = container.querySelector('[data-testid="project-board-link-b-42"]');
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('/boards/b-42');
    expect(link.textContent).toContain('ส่วนตัว');

    const editBtn = container.querySelector('[data-testid="project-board-edit-b-42"]');
    act(() => {
      editBtn.click();
    });
    expect(mockNavigate).toHaveBeenCalledWith(
      '/boards/b-42',
      expect.objectContaining({
        state: expect.objectContaining({
          boardOrigin: expect.objectContaining({ kind: 'project', projectId: '7' }),
        }),
      }),
    );
  });

  it('เจ้าของบอร์ดเห็นปุ่มลบและยืนยันลบแล้วรายการอัปเดตทันที ส่วนผู้ที่ไม่ใช่เจ้าของไม่เห็นปุ่มลบ', async () => {
    localStorage.setItem(
      BOARD_STORAGE_KEY,
      JSON.stringify([
        { id: 'b-own', title: 'My Board', projectId: '7', ownerId: 'emp-001', visibility: 'private' },
        { id: 'b-other', title: 'Shared Public', projectId: '7', ownerId: 'emp-002', visibility: 'public' },
      ]),
    );

    act(() => {
      root.render(<ProjectBoardsPanel projectId={7} />);
    });

    expect(container.querySelector('[data-testid="project-board-delete-b-own"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="project-board-delete-b-other"]')).toBeNull();

    act(() => {
      container.querySelector('[data-testid="project-board-delete-b-own"]').click();
    });
    expect(container.querySelector('[data-testid="project-boards-delete-modal"]')).not.toBeNull();

    await act(async () => {
      container.querySelector('[data-testid="project-boards-delete-confirm"]').click();
    });

    expect(container.querySelector('[data-testid="project-board-link-b-own"]')).toBeNull();
    expect(container.querySelector('[data-testid="project-board-link-b-other"]')).not.toBeNull();
    expect(loadBoards().map((b) => b.id)).toEqual(['b-other']);
  });
});
