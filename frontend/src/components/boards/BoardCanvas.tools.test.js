// frontend/src/components/boards/BoardCanvas.tools.test.js — ทดสอบว่าเครื่องมือบนแคนวาส (เช่น Text และ Message Box) เปิดใช้งานได้ทีละหนึ่งอัน
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import BoardCanvas, { eraseStrokesAtPoint } from './BoardCanvas';
import { connectorPath, resolveConnectorKind } from './shapeGeometry';
import { useMockData } from '../../context/MockDataContext';
import { BOARD_STORAGE_KEY, loadBoards } from '../../utils/boardStore';

if (typeof window !== 'undefined' && !window.PointerEvent) {
  window.PointerEvent = window.MouseEvent;
}

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ state: null }),
  useNavigate: () => jest.fn(),
}));

jest.mock('../../context/MockDataContext', () => ({
  useMockData: jest.fn(),
}));

describe('BoardCanvas mutually exclusive tools', () => {
  let container;
  let root;

  beforeEach(() => {
    localStorage.setItem(
      BOARD_STORAGE_KEY,
      JSON.stringify([{ id: 'b-1', title: 'Test Board', ownerId: 'emp-001', visibility: 'private', items: [], groups: [], connectors: [] }]),
    );
    useMockData.mockReturnValue({ actorId: 'emp-001', projects: [] });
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

  it('เลือก Text tool แล้วปิด Message Box (comment) และเลือก Message Box แล้วปิด Text tool', () => {
    act(() => {
      root.render(<BoardCanvas boardId="b-1" />);
    });

    const commentBtn = container.querySelector('button[aria-label="ปักหมุดความคิดเห็น (C)"]');
    const textBtn = container.querySelector('button[aria-label="ข้อความอิสระ (T)"]');

    act(() => {
      commentBtn.click();
    });
    expect(container.querySelectorAll('.board-dock-btn-active')).toHaveLength(1);
    expect(commentBtn.classList.contains('board-dock-btn-active')).toBe(true);
    expect(textBtn.classList.contains('board-dock-btn-active')).toBe(false);

    act(() => {
      textBtn.click();
    });
    expect(container.querySelectorAll('.board-dock-btn-active')).toHaveLength(1);
    expect(textBtn.classList.contains('board-dock-btn-active')).toBe(true);
    expect(commentBtn.classList.contains('board-dock-btn-active')).toBe(false);

    act(() => {
      commentBtn.click();
    });
    expect(container.querySelectorAll('.board-dock-btn-active')).toHaveLength(1);
    expect(commentBtn.classList.contains('board-dock-btn-active')).toBe(true);
    expect(textBtn.classList.contains('board-dock-btn-active')).toBe(false);
  });

  it('กดปุ่ม Group Frame ยังไม่สร้างกรอบทันที', () => {
    act(() => {
      root.render(<BoardCanvas boardId="b-1" />);
    });

    const groupBtn = container.querySelector('button[aria-label="สร้างกรอบกลุ่ม (G)"]');
    act(() => {
      groupBtn.click();
    });

    expect(groupBtn.classList.contains('board-dock-btn-active')).toBe(true);
    expect(loadBoards()[0].groups).toHaveLength(0);
  });

  it('กด Escape ระหว่างเลือกเครื่องมือ Group Frame จะยกเลิกโดยไม่สร้างกรอบ', () => {
    act(() => {
      root.render(<BoardCanvas boardId="b-1" />);
    });

    const groupBtn = container.querySelector('button[aria-label="สร้างกรอบกลุ่ม (G)"]');
    act(() => {
      groupBtn.click();
    });
    expect(groupBtn.classList.contains('board-dock-btn-active')).toBe(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(groupBtn.classList.contains('board-dock-btn-active')).toBe(false);
    expect(loadBoards()[0].groups).toHaveLength(0);
  });

  it('เลือก Pencil และ Eraser สลับกันได้อย่างเป็นอิสระ (mutually exclusive)', () => {
    act(() => {
      root.render(<BoardCanvas boardId="b-1" />);
    });

    const pencilBtn = container.querySelector('button[aria-label="วาดมืออิสระ (P)"]');
    const eraserBtn = container.querySelector('button[aria-label="ยางลบเส้นวาด (E)"]');

    act(() => {
      pencilBtn.click();
    });
    expect(container.querySelectorAll('.board-dock-btn-active')).toHaveLength(1);
    expect(pencilBtn.classList.contains('board-dock-btn-active')).toBe(true);
    expect(eraserBtn.classList.contains('board-dock-btn-active')).toBe(false);

    act(() => {
      eraserBtn.click();
    });
    expect(container.querySelectorAll('.board-dock-btn-active')).toHaveLength(1);
    expect(eraserBtn.classList.contains('board-dock-btn-active')).toBe(true);
    expect(pencilBtn.classList.contains('board-dock-btn-active')).toBe(false);
  });

  it('eraseStrokesAtPoint ลบเฉพาะเส้นวาดที่ถูกจุด/ลากผ่าน และคงวัตถุอื่นไว้', () => {
    const items = [
      { id: 'd1', type: 'drawing', x: 100, y: 100, width: 50, height: 40, strokeWidth: 4, points: [[119, 120], [121, 120]] },
      { id: 'd2', type: 'drawing', x: 300, y: 300, width: 60, height: 60, strokeWidth: 4, points: [[319, 320], [321, 320]] },
      { id: 's1', type: 'sticky', x: 100, y: 100, width: 120, height: 120 },
      { id: 't1', type: 'text', x: 105, y: 105, width: 80, height: 30 },
      { id: 'sh1', type: 'shape', x: 95, y: 95, width: 100, height: 100 },
    ];

    const step1 = eraseStrokesAtPoint(items, 120, 120);
    expect(step1.changed).toBe(true);
    expect(step1.items.map((i) => i.id)).toEqual(['d2', 's1', 't1', 'sh1']);

    const step2 = eraseStrokesAtPoint(step1.items, 320, 320);
    expect(step2.changed).toBe(true);
    expect(step2.items.map((i) => i.id)).toEqual(['s1', 't1', 'sh1']);
  });

  it('ลบเฉพาะบางส่วนของเส้นวาด (กลางเส้น / ปลายเส้น) และ Shift+Eraser ลบทั้งวัตถุ', () => {
    const stroke = {
      id: 'd-poly',
      type: 'drawing',
      x: 0,
      y: 0,
      width: 220,
      height: 20,
      strokeColor: '#2F5BD0',
      strokeWidth: 4,
      strokeStyle: 'solid',
      points: [[10, 10], [50, 10], [100, 10], [150, 10], [200, 10]],
    };

    // Erase middle point (100, 10) -> splits into 2 strokes preserving both sides and styling
    const mid = eraseStrokesAtPoint([stroke], 100, 10, { radius: 12 });
    expect(mid.changed).toBe(true);
    expect(mid.items).toHaveLength(2);
    expect(mid.items[0].points[0]).toEqual([10, 10]);
    expect(mid.items[0].points[1]).toEqual([50, 10]);
    expect(mid.items[0].points[2][0]).toBeCloseTo(86, 3);
    expect(mid.items[1].points[0][0]).toBeCloseTo(114, 3);
    expect(mid.items[1].points[1]).toEqual([150, 10]);
    expect(mid.items[1].points[2]).toEqual([200, 10]);
    expect(mid.items[0].strokeColor).toBe('#2F5BD0');
    expect(mid.items[1].strokeWidth).toBe(4);

    // Erase near endpoint (10, 10) -> trims endpoint
    const end = eraseStrokesAtPoint([stroke], 10, 10, { radius: 12 });
    expect(end.changed).toBe(true);
    expect(end.items).toHaveLength(1);
    expect(end.items[0].points[0][0]).toBeCloseTo(24, 3);
    expect(end.items[0].points.slice(1)).toEqual([[50, 10], [100, 10], [150, 10], [200, 10]]);

    // Shift + Eraser (wholeObject: true) -> deletes entire stroke
    const whole = eraseStrokesAtPoint([stroke], 100, 10, { radius: 12, wholeObject: true });
    expect(whole.changed).toBe(true);
    expect(whole.items).toHaveLength(0);
  });

  it('สร้างตัวเชื่อมใหม่ผ่าน Quick Connect แล้วได้ชนิด elbowArrow และเส้นทางมุมฉาก', () => {
    localStorage.setItem(
      BOARD_STORAGE_KEY,
      JSON.stringify([{
        id: 'b-1',
        title: 'Flowchart',
        ownerId: 'emp-001',
        visibility: 'private',
        items: [
          { id: 's1', type: 'shape', shape: 'rect', x: 100, y: 100, width: 120, height: 80, text: 'A' },
          { id: 's2', type: 'shape', shape: 'rect', x: 400, y: 260, width: 120, height: 80, text: 'B' },
        ],
        groups: [],
        connectors: [],
      }]),
    );

    act(() => {
      root.render(<BoardCanvas boardId="b-1" />);
    });

    const firstShape = container.querySelector('[data-obj-id="s1"]');
    act(() => {
      firstShape.click();
    });

    const quickRight = container.querySelector('.board-quick-connect-right');
    if (quickRight) {
      act(() => {
        quickRight.click();
      });
      const secondShape = container.querySelector('[data-obj-id="s2"]');
      act(() => {
        secondShape.click();
      });
      const savedConns = loadBoards()[0].connectors;
      expect(savedConns).toHaveLength(1);
      expect(savedConns[0].kind).toBe('elbowArrow');
      expect(resolveConnectorKind(savedConns[0].kind).route).toBe('elbow');
      const d = connectorPath(savedConns[0], loadBoards()[0].items);
      expect(d).toContain('Q ');
    }
  });
});
