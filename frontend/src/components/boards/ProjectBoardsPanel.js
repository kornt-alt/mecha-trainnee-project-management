// frontend/src/components/boards/ProjectBoardsPanel.js — แผง "บอร์ดโปรเจกต์" ในแท็บภาพรวมของ Project Workspace
//
// Reads the existing frontend-only board storage (utils/boardStore.js) and shows only the boards
// linked to one project. It owns no state of its own beyond the derived list: there is no second
// copy of board data and no cache, so the panel can never drift from the Boards Overview.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BOARD_STORAGE_KEY, boardPath, boardsOfProject, canViewBoard, loadBoards, normalizeBoardId } from '../../utils/boardStore';
import { useMockData } from '../../context/MockDataContext';
import { boardOriginState } from '../../utils/boardNavigation';

const VISIBILITY_LABEL = { public: 'สาธารณะ', private: 'ส่วนตัว' };

// Keeps an unparseable updatedAt from rendering "Invalid Date" inside the workspace.
function formatUpdated(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('th-TH');
}

export default function ProjectBoardsPanel({ project, projectId }) {
  const { actorId } = useMockData();
  // Accept either the project object or a bare id — callers in the workspace use both shapes,
  // and Project ids are numbers while board projectIds are strings (boardsOfProject normalises).
  const resolvedProjectId = projectId !== undefined && projectId !== null ? projectId : project?.id;
  const hasProject = resolvedProjectId !== undefined && resolvedProjectId !== null && String(resolvedProjectId) !== '';

  const [linkedBoards, setBoards] = useState(() => (hasProject ? boardsOfProject(loadBoards(), resolvedProjectId) : []));

  // loadBoards() already swallows malformed/quota/privacy failures and returns [], and
  // boardsOfProject returns [] for unusable input, so a broken storage never crashes the workspace.
  const refresh = useCallback(() => {
    setBoards(hasProject ? boardsOfProject(loadBoards(), resolvedProjectId) : []);
  }, [hasProject, resolvedProjectId]);

  // Re-read on mount and whenever the project changes.
  useEffect(() => {
    refresh();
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
  // Intent flag (not an auto-opened modal) so the Overview decides when to show the create form
  // and can guard against the effect running twice.
  const createHref = `/boards?project=${resolvedProjectId}&create=1`;

  return (
    <section className="project-detail-panel" aria-labelledby="project-boards-title" data-testid="project-boards-panel">
      <div className="project-detail-panel-heading">
        <div>
          <h2 id="project-boards-title">บอร์ดโปรเจกต์</h2>
          <small className="project-detail-open-count" data-testid="project-boards-count">{boards.length} บอร์ด</small>
        </div>
        <div className="d-flex align-items-center gap-2">
          <Link to={createHref} className="project-detail-link-btn" data-testid="project-boards-create">สร้างบอร์ด</Link>
          <Link to={overviewHref} className="project-detail-link-btn">เปิด Boards</Link>
        </div>
      </div>

      {boards.length === 0 ? (
        <p className="workspace-muted-copy mb-0" data-testid="project-boards-empty">
          ยังไม่มีบอร์ดในโปรเจกต์นี้ — เปิด Boards เพื่อสร้างบอร์ดแรก
        </p>
      ) : (
        <ul className="project-detail-team-list" data-testid="project-boards-list">
          {boards.map((board) => {
            const updated = formatUpdated(board.updatedAt || board.createdAt);
            const visibility = VISIBILITY_LABEL[board.visibility] || VISIBILITY_LABEL.private;
            // A board whose stored id cannot be used is listed but not linked, so the workspace can
            // never produce a `/boards/undefined` URL.
            const usableId = normalizeBoardId(board.id);
            const content = (
              <>
                <strong>{board.title || 'Untitled board'}</strong>
                <small>{visibility}{updated ? ` · อัปเดต ${updated}` : ''}</small>
              </>
            );
            return (
              <li key={usableId || `invalid-${board.title || 'board'}-${board.createdAt || ''}`}>
                {usableId ? (
                  <Link
                    to={boardPath(usableId)}
                    state={boardOriginState('project', { projectId: resolvedProjectId, from: `/projects/${resolvedProjectId}` })}
                    className="project-detail-team-person"
                    data-testid={`project-board-link-${usableId}`}
                  >
                    {content}
                  </Link>
                ) : (
                  <span className="project-detail-team-person is-disabled" data-testid="project-board-link-invalid">{content}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
