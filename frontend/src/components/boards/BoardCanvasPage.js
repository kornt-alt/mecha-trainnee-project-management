// frontend/src/components/boards/BoardCanvasPage.js — Route wrapper for full-screen board canvas.
//
// The route parameter is validated here as well as inside the canvas: an unusable id (missing, blank,
// "undefined", or malformed) must never be treated as "open the first board". Unknown ids are handled by
// the canvas' own Board Not Found state, which keeps storage untouched.
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import BoardCanvas from './BoardCanvas';
import { normalizeBoardId } from '../../utils/boardStore';

export default function BoardCanvasPage() {
  const { boardId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const usableId = normalizeBoardId(boardId);

  // Exit uses the router/history origin recorded when the board was opened (see utils/boardNavigation).
  // A board opened without any origin falls back to the overview.
  return (
    <BoardCanvas
      key={usableId || 'invalid-board'}
      boardId={usableId || undefined}
      routeState={location.state}
      onClose={() => navigate('/boards')}
    />
  );
}
