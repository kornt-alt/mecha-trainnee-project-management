// frontend/src/components/boards/ProjectBoardsPanel.js — แผง "บอร์ดโปรเจกต์" ในแท็บภาพรวมของ Project Workspace
//
// โหมด mock อ่าน localStorage · โหมด api อ่าน server (listBoardsRemote) — Shows only the boards
// linked to one project. It owns no state of its own beyond the derived list: there is no second
// copy of board data and no cache, so the panel can never drift from the Boards Overview.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from 'react-bootstrap';
import { BOARD_STORAGE_KEY, boardPath, boardsOfProject, boardsOnServer, deleteBoardAnywhere, canViewBoard, isOwnedByActor, listBoardsRemote, loadBoards, normalizeBoardId } from '../../utils/boardStore';
import { useMockData } from '../../context/MockDataContext';
import { boardOriginState } from '../../utils/boardNavigation';
import { ChevronRight, LayoutDashboard, Pencil, Plus, Trash2 } from '../common/Icons';
import CreateBoardModal from './CreateBoardModal';

const VISIBILITY_LABEL = { public: 'สาธารณะ', private: 'ส่วนตัว' };

// Keeps an unparseable updatedAt from rendering "Invalid Date" inside the workspace.
function formatUpdated(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('th-TH');
}

export default function ProjectBoardsPanel({ project, projectId }) {
  const { actorId, projects } = useMockData();
  const navigate = useNavigate();
  const [showCreate, setShowCreate] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [saveError, setSaveError] = useState('');
  // Accept either the project object or a bare id — callers in the workspace use both shapes,
  // and Project ids are numbers while board projectIds are strings (boardsOfProject normalises).
  const resolvedProjectId = projectId !== undefined && projectId !== null ? projectId : project?.id;
  const hasProject = resolvedProjectId !== undefined && resolvedProjectId !== null && String(resolvedProjectId) !== '';

  const [linkedBoards, setBoards] = useState(() => (hasProject && !boardsOnServer ? boardsOfProject(loadBoards(), resolvedProjectId) : []));

  // loadBoards() already swallows malformed/quota/privacy failures and returns [], and
  // boardsOfProject returns [] for unusable input, so a broken storage never crashes the workspace.
  // โหมด api: requestRef กันคำตอบเก่า (เปลี่ยนโปรเจกต์ / ออกจากหน้าไปแล้ว) ทับข้อมูลใหม่
  const requestRef = useRef(0);
  const refresh = useCallback(() => {
    if (boardsOnServer) {
      const request = ++requestRef.current;
      if (!hasProject) { setBoards([]); return; }
      listBoardsRemote()
        .then((list) => { if (request === requestRef.current) { setBoards(boardsOfProject(list, resolvedProjectId)); setSaveError(''); } })
        .catch((err) => { if (request === requestRef.current) setSaveError(`โหลดบอร์ดไม่สำเร็จ: ${err.message}`); });
      return;
    }
    setBoards(hasProject ? boardsOfProject(loadBoards(), resolvedProjectId) : []);
  }, [hasProject, resolvedProjectId]);

  // Re-read on mount and whenever the project changes.
  useEffect(() => {
    refresh();
    return () => { requestRef.current += 1; };
  }, [refresh]);

  useEffect(() => {
    const onFocus = () => refresh();
    // Fires only for changes made in *other* documents (another tab). event.key === null means
    // storage.clear(), which also affects us. Same-tab returns are covered by the focus handler.
    const onStorage = (event) => {
      if (event.key !== null && event.key !== BOARD_STORAGE_KEY) return;
      refresh();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('storage', onStorage);
    };
  }, [refresh]);

  const boards = linkedBoards.filter((board) => canViewBoard(board, actorId));

  if (!hasProject) return null;

  const overviewHref = `/boards?project=${resolvedProjectId}`;
  const originState = boardOriginState('project', { projectId: resolvedProjectId, from: `/projects/${resolvedProjectId}` });

  return (
    <section className="project-boards-card w-100" aria-labelledby="project-boards-title" data-testid="project-boards-panel">
      <div className="project-detail-panel-heading flex-wrap flex-md-nowrap gap-3 mb-3">
        <div className="d-flex align-items-start gap-3 min-w-0">
          <span className="project-boards-header-icon" aria-hidden="true">
            <LayoutDashboard size={20} />
          </span>
          <div className="min-w-0">
            <div className="d-flex align-items-center gap-2">
              <h2 id="project-boards-title" className="mb-0 fw-bold">บอร์ดโปรเจกต์</h2>
              <span className="project-boards-count-pill" data-testid="project-boards-count">{boards.length}</span>
            </div>
            <small className="text-muted d-block mt-1">บอร์ดไวท์บอร์ดที่เชื่อมโยงกับโปรเจกต์นี้</small>
          </div>
        </div>
        <div className="d-flex align-items-center gap-3 flex-shrink-0">
          <Link to={overviewHref} className="project-boards-overview-link">เปิด Boards →</Link>
          <Button
            type="button"
            onClick={() => setShowCreate(true)}
            className="project-boards-create-btn"
            data-testid="project-boards-create"
          >
            <Plus size={15} />
            สร้างบอร์ด
          </Button>
        </div>
      </div>

      {boards.length === 0 ? (
        <p className="workspace-muted-copy mb-0" data-testid="project-boards-empty">
          ยังไม่มีบอร์ดในโปรเจกต์นี้ — กด “สร้างบอร์ด” เพื่อสร้างบอร์ดแรก
        </p>
      ) : (
        <ul className="list-unstyled d-flex flex-column gap-2 mb-0" data-testid="project-boards-list">
          {boards.map((board) => {
            const updated = formatUpdated(board.updatedAt || board.createdAt);
            const visibility = VISIBILITY_LABEL[board.visibility] || VISIBILITY_LABEL.private;
            const usableId = normalizeBoardId(board.id);
            const boardTitle = board.title || 'Untitled board';
            const canDelete = Boolean(usableId) && isOwnedByActor(board, actorId);
            return (
              <li
                key={usableId || `invalid-${boardTitle}-${board.createdAt || ''}`}
                className="project-boards-row"
              >
                {usableId ? (
                  <>
                    <Link
                      to={boardPath(usableId)}
                      state={originState}
                      className="d-flex align-items-center gap-3 text-decoration-none text-dark flex-grow-1 min-w-0"
                      data-testid={`project-board-link-${usableId}`}
                    >
                      <span className="project-boards-row-icon" aria-hidden="true">
                        <LayoutDashboard size={16} />
                      </span>
                      <strong className="text-truncate">{boardTitle}</strong>
                      <span className="project-boards-visibility-pill">{visibility}</span>
                    </Link>
                    <div className="d-flex align-items-center gap-2 flex-shrink-0">
                      {updated && <small className="text-muted text-nowrap d-none d-sm-inline">{updated}</small>}
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="project-boards-edit-btn"
                        aria-label={`แก้ไขบอร์ด ${boardTitle}`}
                        data-testid={`project-board-edit-${usableId}`}
                        onClick={() => navigate(boardPath(usableId), { state: originState })}
                      >
                        <Pencil size={15} />
                      </Button>
                      {canDelete && (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="project-boards-edit-btn text-danger"
                          aria-label={`ลบบอร์ด ${boardTitle}`}
                          data-testid={`project-board-delete-${usableId}`}
                          onClick={() => setPendingDelete(board)}
                        >
                          <Trash2 size={15} />
                        </Button>
                      )}
                      <Link to={boardPath(usableId)} state={originState} aria-label={`เปิดบอร์ด ${boardTitle}`} className="project-boards-chevron">
                        <ChevronRight size={16} />
                      </Link>
                    </div>
                  </>
                ) : (
                  <div className="d-flex align-items-center gap-2 text-muted" data-testid="project-board-link-invalid">
                    <span className="project-boards-row-icon" aria-hidden="true">
                      <LayoutDashboard size={16} />
                    </span>
                    <strong>{boardTitle}</strong>
                    <span className="project-boards-visibility-pill">{visibility}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <CreateBoardModal
        show={showCreate}
        onClose={() => setShowCreate(false)}
        actorId={actorId}
        visibleProjects={projects || []}
        initialProjectId={resolvedProjectId}
        initialProjectLocked
        onCreated={(created) => {
          setShowCreate(false);
          navigate(boardPath(created.id), { state: originState });
        }}
      />

      {saveError && <p className="text-danger" role="alert">{saveError}</p>}
      {pendingDelete && (
        <div className="boards-modal-overlay" onClick={() => setPendingDelete(null)} data-testid="project-boards-delete-modal">
          <div className="boards-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="boards-modal-title">ยืนยันการลบบอร์ด</h3>
            <p className="text-muted small mb-0">
              “{pendingDelete.title || 'Untitled board'}” {boardsOnServer ? 'จะถูกลบถาวร ทุกคนที่เห็นบอร์ดนี้จะเปิดไม่ได้อีก' : 'จะถูกลบออกจากเบราว์เซอร์เครื่องนี้อย่างถาวร'} — ตัวโปรเจกต์และงานในโปรเจกต์จะไม่ถูกลบ
            </p>
            <div className="boards-modal-actions">
              <Button variant="light" type="button" onClick={() => setPendingDelete(null)}>ยกเลิก</Button>
              <Button
                variant="danger"
                type="button"
                data-testid="project-boards-delete-confirm"
                onClick={async () => {
                  const id = normalizeBoardId(pendingDelete.id);
                  const result = await deleteBoardAnywhere(id, actorId);
                  if (!result.ok) { setSaveError(result.error ? `ลบบอร์ดไม่สำเร็จ: ${result.error}` : 'ลบบอร์ดไม่สำเร็จ กรุณาลองอีกครั้ง'); return; }
                  if (result.removed) setBoards((current) => (result.boards ? boardsOfProject(result.boards, resolvedProjectId) : current.filter((board) => normalizeBoardId(board.id) !== id)));
                  setSaveError('');
                  setPendingDelete(null);
                }}
              >
                ลบบอร์ด
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
