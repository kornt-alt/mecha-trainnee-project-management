// frontend/src/components/boards/BoardsOverview.js — หน้ารวมบอร์ด: My Boards / Shared With Me / Public Boards, ค้นหา, กรองโปรเจกต์, สร้าง/เปิดบอร์ด
import { useMemo, useRef, useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Form } from 'react-bootstrap';
import { useMockData } from '../../context/MockDataContext';
import { canViewBoard, createBlankBoard, boardPath, deleteBoardByIdForActor, isOwnedByActor, loadBoards, normalizeBoardId, normalizeProjectId, resolveBoardProject, saveBoards } from '../../utils/boardStore';
import { boardOriginState } from '../../utils/boardNavigation';
import { Folder, LayoutDashboard, Plus, Trash2 } from '../common/Icons';
import '../../styles/boards.css';

const SECTIONS = [
  { key: 'mine', title: 'บอร์ดของฉัน' },
  { key: 'shared', title: 'แชร์กับฉัน' },
  { key: 'public', title: 'บอร์ดสาธารณะ' },
];

export default function BoardsOverview() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { projects, actorId } = useMockData();
  const [boards, setBoards] = useState(() => loadBoards());
  const [query, setQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [visibility, setVisibility] = useState('private');
  const [projectId, setProjectId] = useState('');
  const [projectLocked, setProjectLocked] = useState(false);
  const [staleProjectId, setStaleProjectId] = useState('');
  // กัน StrictMode (และ effect ที่รันซ้ำ) เปิด modal ซ้ำหรือสร้างบอร์ดซ้อนจาก deep link เดียวกัน
  const handledIntentRef = useRef(null);

  // projects จาก MockDataContext กรองตามสิทธิ์แล้ว (visibleProjects) — หน้าใหม่ไม่ต้องกรองซ้ำตาม utils/access.js
  const visibleProjects = projects;

  // อ่านเจตนาจาก URL ตรง ๆ ระหว่าง render เพื่อใช้ทั้งใน effect และใน ref กันการรันซ้ำ
  // normalize id ตั้งแต่ต้นทาง — deep link ที่มีช่องว่าง (เช่น ?project=%20%201%20%20) ต้องหมายถึง
  // โปรเจกต์เดียวกับ "1" ทั้งตัวกรอง ตัวเลือกใน <select> และการเช็คว่าโปรเจกต์มองเห็นได้
  const projectParam = normalizeProjectId(searchParams.get('project') || '');
  const createParam = searchParams.get('create') || '';
  // ผูกได้เฉพาะ id ที่ผู้ใช้มองเห็นจริง — id ที่ถูกลบ/ถูกจำกัดสิทธิ์/พิมพ์ผิด จะไม่ถูกใส่ในบอร์ดใหม่
  const requestedProjectVisible = projectParam
    ? visibleProjects.some((p) => String(p.id) === String(projectParam))
    : false;
  // ลายเซ็นของเจตนารวมผลการ resolve ด้วย เพื่อให้ state แก้ตัวเองได้ถ้ารายการโปรเจกต์มาช้ากว่ารอบแรก
  const intentKey = `${projectParam}|${createParam}|${requestedProjectVisible ? 'visible' : 'unresolved'}`;

  useEffect(() => {
    if (handledIntentRef.current === intentKey) return;
    handledIntentRef.current = intentKey;

    if (projectParam) setProjectFilter(projectParam);
    setProjectId(requestedProjectVisible ? String(projectParam) : '');
    setStaleProjectId(projectParam && !requestedProjectVisible ? projectParam : '');

    if (createParam === '1') {
      // ล็อกโปรเจกต์ไว้เมื่อมาทาง "สร้างบอร์ดในโปรเจกต์นี้" — ผู้ใช้ยังกด "เปลี่ยน" ได้ถ้าต้องการ
      setProjectLocked(requestedProjectVisible);
      setShowCreate(true);
      // เจตนา "สร้างบอร์ด" ใช้ครั้งเดียว: ตัด create ออกจาก URL ด้วย replace (ไม่เพิ่ม history entry)
      // เพื่อให้กด Back หรือรีเฟรชแล้ว modal ไม่เด้งซ้ำ · project ยังอยู่ครบเพื่อคงตัวกรองเดิม
      const rest = new URLSearchParams(searchParams);
      rest.delete('create');
      const qs = rest.toString();
      navigate(qs ? `/boards?${qs}` : '/boards', { replace: true });
    }
  }, [intentKey, projectParam, createParam, requestedProjectVisible, searchParams, navigate]);

  // ตัวกรองอาจชี้ไปที่ project id ที่ไม่อยู่ในรายการที่ผู้ใช้มองเห็น (deep link เก่า / โปรเจกต์ถูกลบ /
  // ถูกจำกัดสิทธิ์) — <select> แบบ controlled ที่ไม่มี <option> รองรับจะแสดงช่องว่าง จึงต้องแสดงเป็นสถานะให้อ่านออก
  const filterProjectUnavailable = projectFilter !== 'all'
    && !visibleProjects.some((p) => String(p.id) === String(projectFilter));

  const closeCreate = () => {
    setShowCreate(false);
    setProjectLocked(false);
    setStaleProjectId('');
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return boards.filter((b) => {
      // normalize ทั้งสองฝั่งก่อนเทียบ (helper เดียวกับ boardStore) — id ที่เก็บไว้มีช่องว่าง
      // (เช่น " 1 ") ต้องจับคู่กับ "1" ได้ และตัวกรองจาก deep link ก็ต้อง trim เช่นกัน
      const projectOk = projectFilter === 'all' || normalizeProjectId(b.projectId) === normalizeProjectId(projectFilter);
      const queryOk = !q || String(b.title || '').toLowerCase().includes(q);
      return projectOk && queryOk;
    });
  }, [boards, query, projectFilter]);

  const sectionBoards = useMemo(() => {
    const me = String(actorId || '');
    const visible = filtered.filter((board) => canViewBoard(board, actorId));
    return {
      mine: visible.filter((b) => String(b.ownerId || '') === me && b.visibility !== 'public'),
      shared: visible.filter((b) => String(b.ownerId || '') !== me),
      public: visible.filter((b) => b.visibility === 'public'),
    };
  }, [filtered, actorId]);

  const persist = (next) => {
    setBoards(next);
    saveBoards(next);
  };

  const openBoard = (id) => navigate(boardPath(id), { state: overviewState() });

  // ── Delete from the overview ──────────────────────────────────
  // Deleting from a list is irreversible here, so it always goes through a confirmation dialog that
  // names the board. Only boards owned by the current actor expose the action (local UI rule only).
  const [pendingDelete, setPendingDelete] = useState(null);

  const requestDelete = (board) => {
    if (!isOwnedByActor(board, actorId)) return;
    setPendingDelete(board);
  };

  const cancelDelete = () => setPendingDelete(null);

  const confirmDelete = () => {
    if (!pendingDelete) return;
    const id = normalizeBoardId(pendingDelete.id);
    // Re-read storage so a stale in-memory list can never drop somebody else's board.
    const { removed, boards: next } = deleteBoardByIdForActor(loadBoards(), id, actorId);
    if (removed) persist(next);
    setPendingDelete(null);
  };

  const lockedProject = visibleProjects.find((p) => String(p.id) === String(projectId)) || null;

  // Stamp the origin so the canvas can send the user back here (filters included) via Exit/Delete.
  const overviewLocation = () => `/boards${projectFilter !== 'all' ? `?project=${encodeURIComponent(projectFilter)}` : ''}`;
  const overviewState = () => boardOriginState('overview', { from: overviewLocation() });

  const onCreate = (e) => {
    e.preventDefault();
    // Validate at the boundary: whatever ended up in state, only a visible project id may be saved.
    const target = visibleProjects.find((p) => String(p.id) === String(projectId));
    const board = createBlankBoard({
      title: title.trim() || 'Untitled board',
      visibility,
      projectId: target ? String(target.id) : '',
      ownerId: actorId || '',
    });
    const next = [board, ...boards];
    persist(next);
    setShowCreate(false);
    setTitle('');
    setVisibility('private');
    setProjectId('');
    setProjectLocked(false);
    setStaleProjectId('');
    navigate(boardPath(board.id), { state: overviewState() });
  };

  return (
    <div className="boards-page" data-testid="boards-page">
      <div className="boards-header">
        <div>
          <h1 className="boards-title">บอร์ด</h1>
          <p className="boards-subtitle">พื้นที่ไวท์บอร์ดสำหรับระดมไอเดีย วางแผน และเชื่อมโยงกับโปรเจกต์</p>
        </div>
        <Button variant="primary" className="boards-create-btn" onClick={() => setShowCreate(true)} data-testid="boards-create-open">
          <Plus size={16} className="me-1" /> สร้างบอร์ด
        </Button>
      </div>

      <div className="boards-toolbar">
        <Form.Control
          className="boards-search"
          placeholder="ค้นหาบอร์ด..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-testid="boards-search"
        />
        <Form.Select
          className="boards-project-filter"
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          data-testid="boards-project-filter"
        >
          <option value="all">ทุกโปรเจกต์</option>
          {visibleProjects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
          {filterProjectUnavailable && (
            <option value={projectFilter}>โปรเจกต์ไม่พร้อมใช้งาน #{projectFilter}</option>
          )}
        </Form.Select>
      </div>

      <div className="boards-note">
        ข้อมูลบอร์ดถูกเก็บในเบราว์เซอร์เครื่องนี้เท่านั้น (frontend-only) ไม่มีการซิงก์ข้ามผู้ใช้/อุปกรณ์ และการแชร์เป็นข้อมูลเมตาใน UI เท่านั้น
      </div>

      {SECTIONS.map((section) => {
        const items = sectionBoards[section.key] || [];
        return (
          <section key={section.key} className="boards-section" data-testid={`boards-section-${section.key}`}>
            <div className="boards-section-head">
              <h2 className="boards-section-title">{section.title}</h2>
              <span className="boards-section-count">{items.length}</span>
            </div>
            {items.length === 0 ? (
              <div className="boards-empty" data-testid={`boards-empty-${section.key}`}>
                <LayoutDashboard size={28} className="boards-empty-icon" />
                <p className="boards-empty-title">ยังไม่มีบอร์ด</p>
                <p className="boards-empty-text">
                  {section.key === 'mine' ? 'สร้างบอร์ดใหม่เพื่อเริ่มทำงานบนแคนวาส' : 'บอร์ดที่เกี่ยวข้องจะแสดงที่นี่'}
                </p>
              </div>
            ) : (
              <div className="boards-grid">
                {items.map((board) => {
                  // แยก 3 สถานะให้ชัด: ไม่ผูกโปรเจกต์ / ผูกกับโปรเจกต์ที่เห็นได้ / ผูกไว้แต่โปรเจกต์ไม่อยู่ในรายการ
                  // (ถูกลบหรืออยู่นอกสิทธิ์) — กรณีหลังห้ามเดาเป็น "ไม่เชื่อมโปรเจกต์" และห้ามเปิดเผยชื่อโปรเจกต์ที่มองไม่เห็น
                  const { state: projectState, project } = resolveBoardProject(board.projectId, visibleProjects);
                  // A stored board with a broken id can still be listed, but must never produce a
                  // `/boards/undefined` link — it renders as an inert card instead.
                  const usableId = normalizeBoardId(board.id);
                  // Only the owner sees a Delete action. `isOwnedByActor` compares the board's stored
                  // ownerId with the current actor — local UI gating for mock data, not real authorisation.
                  const canDelete = Boolean(usableId) && isOwnedByActor(board, actorId);
                  return (
                    <div
                      key={usableId || `invalid-${board.title || 'board'}-${board.createdAt || ''}`}
                      className={`board-card-wrap${usableId ? '' : ' board-card-wrap-invalid'}`}
                    >
                      <button
                        type="button"
                        className={`board-card${usableId ? '' : ' board-card-invalid'}`}
                        onClick={() => usableId && openBoard(usableId)}
                        disabled={!usableId}
                        aria-disabled={!usableId}
                        data-testid={usableId ? `board-card-${usableId}` : 'board-card-invalid'}
                      >
                        <div className="board-card-preview">
                          <LayoutDashboard size={30} className="board-card-preview-icon" />
                        </div>
                        <div className="board-card-body">
                          <div className="board-card-title">{board.title || 'Untitled board'}</div>
                          <div className="board-card-meta">
                            <span className={`board-card-visibility board-card-visibility-${board.visibility}`}>
                              {board.visibility === 'public' ? 'สาธารณะ' : 'ส่วนตัว'}
                            </span>
                            <span
                              className={`board-card-project${projectState === 'linked' ? '' : ' board-card-project-none'}`}
                              data-project-state={projectState}
                              data-testid={usableId ? `board-card-project-${usableId}` : 'board-card-project-invalid'}
                            >
                              {projectState === 'linked' && <><Folder size={12} /> {project.name}</>}
                              {projectState === 'none' && 'ไม่เชื่อมโปรเจกต์'}
                              {projectState === 'unavailable' && 'โปรเจกต์ไม่พร้อมใช้งาน'}
                            </span>
                          </div>
                          <div className="board-card-updated">อัปเดต {new Date(board.updatedAt || board.createdAt).toLocaleString('th-TH')}</div>
                        </div>
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          className="board-card-delete"
                          onClick={() => requestDelete(board)}
                          title={`ลบบอร์ด “${board.title || 'Untitled board'}”`}
                          aria-label={`ลบบอร์ด ${board.title || 'Untitled board'}`}
                          data-testid={`board-card-delete-${usableId}`}
                        >
                          <Trash2 size={14} strokeWidth={2.2} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}

      {pendingDelete && (
        <div className="boards-modal-overlay" onClick={cancelDelete} data-testid="boards-delete-modal">
          <div className="boards-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="boards-delete-title">
            <h3 className="boards-modal-title" id="boards-delete-title">ลบบอร์ดนี้?</h3>
            <p className="boards-modal-text" data-testid="boards-delete-text">
              “{pendingDelete.title || 'Untitled board'}” จะถูกลบออกจากเบราว์เซอร์เครื่องนี้อย่างถาวร
              {pendingDelete.projectId ? ' — ตัวโปรเจกต์และงานในโปรเจกต์จะไม่ถูกลบ' : ''}
            </p>
            <div className="boards-modal-actions">
              <Button variant="light" type="button" onClick={cancelDelete} data-testid="boards-delete-cancel">ยกเลิก</Button>
              <Button variant="danger" type="button" onClick={confirmDelete} data-testid="boards-delete-confirm">ลบบอร์ด</Button>
            </div>
          </div>
        </div>
      )}

      {showCreate && (
        <div className="boards-modal-overlay" onClick={closeCreate} data-testid="boards-create-modal">
          <div className="boards-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="boards-modal-title">สร้างบอร์ดใหม่</h3>
            <form onSubmit={onCreate} className="boards-modal-form">
              <label className="boards-modal-label">ชื่อบอร์ด</label>
              <Form.Control
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="เช่น Sprint Planning"
                data-testid="boards-create-title"
                autoFocus
              />
              <label className="boards-modal-label">การมองเห็น</label>
              <Form.Select value={visibility} onChange={(e) => setVisibility(e.target.value)} data-testid="boards-create-visibility">
                <option value="private">ส่วนตัว</option>
                <option value="public">สาธารณะ</option>
              </Form.Select>
              <label className="boards-modal-label">เชื่อมโยงโปรเจกต์ (ไม่บังคับ)</label>
              {projectLocked && lockedProject ? (
                <div className="d-flex align-items-center justify-content-between gap-2" data-testid="boards-create-project-locked">
                  <span className="fw-semibold">{lockedProject.name}</span>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="p-0"
                    onClick={() => setProjectLocked(false)}
                    data-testid="boards-create-project-change"
                  >
                    เปลี่ยน
                  </Button>
                </div>
              ) : (
                <Form.Select
                  value={projectId}
                  onChange={(e) => { setProjectId(e.target.value); setStaleProjectId(''); }}
                  data-testid="boards-create-project"
                >
                  <option value="">ไม่เชื่อมโยง</option>
                  {visibleProjects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </Form.Select>
              )}
              {staleProjectId && (
                <p className="text-muted small mb-0" role="status" data-testid="boards-create-stale-project">
                  โปรเจกต์ #{staleProjectId} ไม่พร้อมใช้งาน — เลือกโปรเจกต์ใหม่ หรือสร้างเป็นบอร์ดเดี่ยว
                </p>
              )}
              <div className="boards-modal-actions">
                <Button variant="light" type="button" onClick={closeCreate}>ยกเลิก</Button>
                <Button variant="primary" type="submit" data-testid="boards-create-submit">สร้างและเปิด</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
