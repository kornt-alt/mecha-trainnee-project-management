// frontend/src/components/boards/BoardCanvas.js — Infinite-canvas whiteboard object model, interactions, rendering, undo/redo.
//
// Integrates with MECHA conventions: React-Bootstrap modal/dialog patterns, project access via useMockData().access,
// existing icon set (Icons.js), and the dot-grid canvas look from post it.html.
//
// Persistence: frontend-only localStorage via boardStore.js (no backend dependency, no real cross-user sync).
// โหมด api: โหลด / บันทึกบอร์ดที่เปิดอยู่ผ่าน server (getBoardRemote / saveBoardRemote) — บันทึกหน่วง 800ms หลังแก้ล่าสุด
//   ส่ง version ที่โหลดมา (ไม่ตรง = 409 มีคนแก้ก่อน → ให้โหลดใหม่) · ไม่มีสิทธิ์แก้ = ไม่ส่ง + แถบ "ดูได้อย่างเดียว" · ยังไม่ real-time
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMockData } from '../../context/MockDataContext';
import {
  boardsOnServer, canEditBoard, canViewBoard, createBlankBoard, createBoardAnywhere, createObjectId, deleteBoardAnywhere, getBoardRemote,
  isOwnedByActor, listBoardsRemote, loadBoards, normalizeBoardId, resolveBoardProject, saveBoardRemote, touchBoard, updateStoredBoard,
} from '../../utils/boardStore';
import {
  BOARD_ORIGIN_STATE_KEY, boardExitLabel, readBoardOrigin, resolveBoardDeleteDestination, resolveBoardExit,
} from '../../utils/boardNavigation';
import { DEFAULT_PEN_COLOR, DEFAULT_PEN_STYLE, DEFAULT_PEN_WIDTH, MAX_PEN_WIDTH, MIN_PEN_WIDTH, MIN_DRAWING_SIZE, PEN_STYLES, PEN_STYLE_ORDER, PEN_WIDTH_STEP, STICKY_COLORS, STICKY_COLOR_ORDER, clampPenWidth, defaultStickySize, normalizePenColor, penDashArray, penRenderWidth, resolvePenStyle } from './boardTypes';
import { SMOOTHING_DEFAULT, smoothPoints, toStrokePath } from './strokeSmoothing';
import { recognizeHeldShape } from './shapeRecognition';
import {
  CONNECTOR_KIND_ORDER, CONNECTOR_KINDS, CONNECTOR_LIBRARY_LABEL, SHAPE_LIBRARY_CATEGORIES,
  connectorDash, connectorPath, connectorPoints, defaultShapeSize, resolveConnectorKind, shapeLabel, shapePath,
} from './shapeGeometry';
import { computeSmartGuides, isStraight } from './smartGuides';
import { X, Trash2, ChevronLeft, ChevronRight, LayoutGrid, MapOutline, Maximize, Plus, Minus } from '../common/Icons';

// The four directional controls around a selected shape (screenshot 1). Clicking one arms Quick
// Connect: the next shape the user clicks becomes the target and a connector is created between them.
const QUICK_CONNECT_DIRS = [
  { dir: 'up', cls: 'board-quick-connect-up', label: 'เชื่อมขึ้น', rotate: 0 },
  { dir: 'down', cls: 'board-quick-connect-down', label: 'เชื่อมลง', rotate: 180 },
  { dir: 'left', cls: 'board-quick-connect-left', label: 'เชื่อมซ้าย', rotate: 270 },
  { dir: 'right', cls: 'board-quick-connect-right', label: 'เชื่อมขวา', rotate: 90 },
];

function genId(prefix = 'obj') { return createObjectId(prefix); }
function cloneDeep(value) { return JSON.parse(JSON.stringify(value)); }
function newItem(type, overrides = {}) {
  const base = { id: genId(), type, x: 0, y: 0, width: 0, height: 0, zIndex: 10, text: '' };
  return { ...base, ...overrides };
}
function newGroup(overrides = {}) {
  return { id: genId('grp'), title: 'กลุ่มพื้นที่', x: 0, y: 0, width: 400, height: 300, ...overrides };
}
function newConnector(overrides = {}) {
  return { id: genId('conn'), fromId: '', toId: '', ...overrides };
}
function screenToWorld(panX, panY, scale, viewportRect, cx, cy) {
  return { x: (cx - viewportRect.left - panX) / scale, y: (cy - viewportRect.top - panY) / scale };
}

function distanceSquaredToSegment(point, start, end) {
  const dx = end[0] - start[0]; const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return (point[0] - start[0]) ** 2 + (point[1] - start[1]) ** 2;
  const t = Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared));
  return (point[0] - start[0] - t * dx) ** 2 + (point[1] - start[1] - t * dy) ** 2;
}

function segmentDistanceSquared(a, b, c, d) {
  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const onSegment = (p, q, r) => q[0] >= Math.min(p[0], r[0]) - 1e-9 && q[0] <= Math.max(p[0], r[0]) + 1e-9
    && q[1] >= Math.min(p[1], r[1]) - 1e-9 && q[1] <= Math.max(p[1], r[1]) + 1e-9;
  const abc = cross(a, b, c); const abd = cross(a, b, d); const cda = cross(c, d, a); const cdb = cross(c, d, b);
  const intersects = (abc * abd < 0 && cda * cdb < 0)
    || (Math.abs(abc) < 1e-9 && onSegment(a, c, b))
    || (Math.abs(abd) < 1e-9 && onSegment(a, d, b))
    || (Math.abs(cda) < 1e-9 && onSegment(c, a, d))
    || (Math.abs(cdb) < 1e-9 && onSegment(c, b, d));
  if (intersects) return 0;
  return Math.min(distanceSquaredToSegment(a, c, d), distanceSquaredToSegment(b, c, d), distanceSquaredToSegment(c, a, b), distanceSquaredToSegment(d, a, b));
}

function parseDrawingPoints(item) {
  if (Array.isArray(item.points) && item.points.length) return item.points.map((point) => [Number(point[0]), Number(point[1])]);
  const tokens = String(item.path || '').match(/[ML]\s*[-+\d.eE]+\s+[-+\d.eE]+/g) || [];
  return tokens.map((token) => {
    const [, x, y] = token.match(/[ML]\s*([-+\d.eE]+)\s+([-+\d.eE]+)/);
    return [item.x + Number(x), item.y + Number(y)];
  });
}

function splitStroke(item, eraserStart, eraserEnd, radius) {
  const points = parseDrawingPoints(item);
  if (!points.length) return { hit: false, pieces: [item] };
  const hitRadius = radius + Math.max(0, Number(item.strokeWidth) || 0) / 2;
  const hitRadiusSquared = hitRadius * hitRadius;
  const hit = points.length === 1
    ? distanceSquaredToSegment(points[0], eraserStart, eraserEnd) <= hitRadiusSquared
    : points.slice(1).some((point, index) => segmentDistanceSquared(points[index], point, eraserStart, eraserEnd) <= hitRadiusSquared);
  if (!hit) return { hit: false, pieces: [item] };

  // Clip each rendered line segment against the swept eraser capsule, retaining the
  // untouched portions rather than dropping an entire segment on any contact.
  const runs = [];
  let run = [];
  const append = (point) => {
    if (!run.length || Math.hypot(run[run.length - 1][0] - point[0], run[run.length - 1][1] - point[1]) > 0.001) run.push(point);
  };
  const flush = () => { if (run.length) runs.push(run); run = []; };
  const pointAt = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const distanceAt = (a, b, t) => distanceSquaredToSegment(pointAt(a, b, t), eraserStart, eraserEnd);
  const outsideIntervals = (a, b) => {
    let lo = 0; let hi = 1;
    for (let step = 0; step < 36; step += 1) {
      const m1 = lo + (hi - lo) / 3; const m2 = hi - (hi - lo) / 3;
      if (distanceAt(a, b, m1) <= distanceAt(a, b, m2)) hi = m2; else lo = m1;
    }
    const minimum = (lo + hi) / 2;
    if (distanceAt(a, b, minimum) > hitRadiusSquared) return [[0, 1]];
    let left = 0; let right = minimum;
    for (let step = 0; step < 36; step += 1) {
      const mid = (left + right) / 2;
      if (distanceAt(a, b, mid) <= hitRadiusSquared) right = mid; else left = mid;
    }
    const entry = right;
    left = minimum; right = 1;
    for (let step = 0; step < 36; step += 1) {
      const mid = (left + right) / 2;
      if (distanceAt(a, b, mid) <= hitRadiusSquared) left = mid; else right = mid;
    }
    return [[0, entry], [right, 1]].filter(([from, to]) => to - from > 1e-6);
  };
  if (points.length === 1) flush();
  else points.slice(1).forEach((end, index) => {
    const start = points[index];
    const intervals = outsideIntervals(start, end);
    if (intervals.length === 1 && intervals[0][0] === 0 && intervals[0][1] === 1) {
      append(start); append(end);
    } else {
      if (intervals[0] && intervals[0][0] === 0) { append(start); append(pointAt(start, end, intervals[0][1])); }
      flush();
      const last = intervals[intervals.length - 1];
      if (last && last[1] === 1) { append(pointAt(start, end, last[0])); append(end); }
      else flush();
    }
  });
  flush();
  const padding = Math.ceil((Number(item.strokeWidth) || 1) / 2) + 2;
  const pieces = runs.map((runPoints, index) => {
    const minX = Math.min(...runPoints.map((point) => point[0]));
    const minY = Math.min(...runPoints.map((point) => point[1]));
    const maxX = Math.max(...runPoints.map((point) => point[0]));
    const maxY = Math.max(...runPoints.map((point) => point[1]));
    const piecePoints = runPoints.map(([px, py]) => [px, py]);
    return {
      ...item,
      id: index === 0 ? item.id : genId('obj'),
      x: minX - padding, y: minY - padding,
      width: Math.max(MIN_DRAWING_SIZE, maxX - minX + padding * 2),
      height: Math.max(MIN_DRAWING_SIZE, maxY - minY + padding * 2),
      points: piecePoints,
      path: toStrokePath(piecePoints, -minX + padding, -minY + padding),
    };
  });
  return { hit: true, pieces };
}

export function eraseStrokesAtPoint(items = [], x, y, options = {}) {
  const { radius = 12, wholeObject = false, prevX = x, prevY = y } = typeof options === 'number' ? { radius: options } : options;
  let changed = false;
  const nextItems = [];
  const start = [prevX, prevY]; const end = [x, y];
  items.forEach((item) => {
    if (item.type !== 'drawing') { nextItems.push(item); return; }
    const result = splitStroke(item, start, end, radius);
    if (!result.hit) { nextItems.push(item); return; }
    changed = true;
    nextItems.push(...(wholeObject ? [] : result.pieces));
  });
  return { changed, items: nextItems };
}

export default function BoardCanvas({ boardId, onClose, routeState }) {

  // ── Component state ──────────────────────────────────────────────────────────
  const { actorId, viewer, projects } = useMockData();
  const navigate = useNavigate();
  // โหมด api — สถานะบันทึก: '' | 'saving' | 'saved' | 'error' | 'conflict' · version ล่าสุดที่ server ยืนยัน
  const [saveStatus, setSaveStatus] = useState('');
  const [loadError, setLoadError] = useState('');
  const versionRef = useRef(null);
  const remoteTimerRef = useRef(null);
  const remoteBusyRef = useRef(false);
  const remoteAgainRef = useRef(false);
  const creatingRef = useRef(false); // กันกดสร้างบอร์ดซ้ำระหว่างรอ server
  const location = useLocation();
  // Prefer the state the route wrapper captured; fall back to the router's own location state so the
  // canvas also works when mounted directly (e.g. in isolation).
  const navigationState = routeState || location.state;

  const boardRef = useRef(null);
  const boardsRef = useRef([]);
  const [boards, setBoards] = useState([]);
  const [board, setBoardState] = useState(null);
  const boardStateRef = useRef(null);
  const lastSavedBoardRef = useRef(null);
  const actorIdRef = useRef(actorId);
  actorIdRef.current = actorId;
  // All board state transitions after loading pass through this permission boundary.
  const setBoard = useCallback((next) => {
    const current = boardStateRef.current;
    if (current && !canEditBoard(current, actorIdRef.current)) return;
    const value = typeof next === 'function' ? next(current) : next;
    boardStateRef.current = value;
    setBoardState(value);
  }, []);
  const canEditCurrentBoard = canEditBoard(board, actorId);
  const canManageCurrentBoard = isOwnedByActor(board, actorId);
  // เปลี่ยนชื่อ: mock = เจ้าของ · api = ทุกคนที่แก้ได้ (PUT /boards/:id ให้ผู้ร่วมแก้เปลี่ยนชื่อได้)
  const canRenameBoard = boardsOnServer ? canEditCurrentBoard : canManageCurrentBoard;
  const loadedBoardIdRef = useRef(null);
  useEffect(() => { boardStateRef.current = board; }, [board]);
  useEffect(() => { boardsRef.current = boards; }, [boards]);

  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [scale, setScale] = useState(1);

  const [currentTool, setCurrentTool] = useState('select');
  // Temporary hand tool while the Spacebar is held (common desktop design-app behaviour). The tool the
  // user actually chose lives in `currentTool` and is restored the moment Space is released.
  const [spacePan, setSpacePan] = useState(false);
  // Separate from `spacePan`: the fist is shown only during an actual pan drag, and must clear on
  // pointerup even when the release happens outside the viewport.
  const [spaceDragging, setSpaceDragging] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [eraserCursor, setEraserCursor] = useState(null);
  const [openFlyout, setOpenFlyout] = useState(null);

  const activateTool = useCallback((tool) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current) && !['select', 'pan'].includes(tool)) return;
    setCurrentTool(tool);
    setOpenFlyout(null);
    if (tool !== 'eraser') setEraserCursor(null);
  }, []);

  const openToolFlyout = useCallback((flyout) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    setOpenFlyout(flyout);
    setCurrentTool(flyout === 'draw' ? 'draw' : 'select');
  }, []);
  // Shape-library categories are expanded by default. Collapsing one is only a view preference — it
  // never changes which tools exist, and it resets when the picker is closed and reopened.
  const [collapsedLibraryGroups, setCollapsedLibraryGroups] = useState(new Set());
  const toggleLibraryGroup = useCallback((id) => {
    setCollapsedLibraryGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  const [penColor, setPenColor] = useState(DEFAULT_PEN_COLOR);
  const [penStyle, setPenStyle] = useState(DEFAULT_PEN_STYLE);
  const [penWidth, setPenWidth] = useState(DEFAULT_PEN_WIDTH);
  const [activeNoteColor, setActiveNoteColor] = useState('yellow');

  const [selectedIds, setSelectedIds] = useState(new Set());
  // Shape text is edited only on explicit double-click. A shape's text lives on the shape item itself;
  // there is no separate text object, and no always-on input stealing clicks or focus.
  const [editingShapeId, setEditingShapeId] = useState(null);
  const shapeEditRef = useRef(null);
  // Snapshot taken when a text editor opens; pushed on close so one edit == one undo step.
  const textEditRef = useRef(null);
  const zCounterRef = useRef(10);

  // ── History (undo/redo) state (declared early so effects can reference it) ──
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  // Mirror of the two stacks. Keyboard undo fires from a native listener that may run several times
  // before React re-renders; reading the refs (never the state closure) is what makes successive
  // Ctrl+Z presses each undo a different action instead of repeating the first one.
  const undoRef = useRef([]);
  const redoRef = useRef([]);

  const [connectorFromId, setConnectorFromId] = useState(null);
  const [rightDrawerMode, setRightDrawerMode] = useState(null);
  const [minimapVisible, setMinimapVisible] = useState(false);
  const [navDropdownOpen, setNavDropdownOpen] = useState(false);
  const [boardTitleEdit, setBoardTitleEdit] = useState('');
  const [saveError, setSaveError] = useState('');

  const [projectLinkModalOpen, setProjectLinkModalOpen] = useState(false);
  const [projectLinkInput, setProjectLinkInput] = useState('');

  const [createBoardModalOpen, setCreateBoardModalOpen] = useState(false);
  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [newBoardVisibility, setNewBoardVisibility] = useState('private');
  const [newBoardProjectId, setNewBoardProjectId] = useState('');

  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  // Route ids are validated before lookup: a stale/garbage id must show "not found", never load a
  // different board or rewrite storage. `loaded` keeps the first paint from flashing the empty state.
  const [notFound, setNotFound] = useState(false);
  // Why the reader is on this board — decides where Exit/Delete send them (see utils/boardNavigation).
  const [exitReason, setExitReason] = useState('overviewFallback');
  const entryStateRef = useRef(null);
  const openBoardRef = useRef(null);

  const [selectionBarRect, setSelectionBarRect] = useState({ left: 0, top: 0, visible: false });

  const interaction = useRef(null);
  const textSaveTimer = useRef(null);
  const lastPointerButtonRef = useRef(null);
  // Live alignment guides while dragging. Rendered as a temporary overlay inside the world layer and
  // cleared the instant the drag ends, so nothing permanent is added to the canvas.
  const [activeGuides, setActiveGuides] = useState([]);
  const setGuides = useCallback((next) => setActiveGuides(next), []);
  // Text typed into a sticky/text item is saved on a debounce; leaving the board must flush it first
  // or the last keystrokes are lost.
  const pendingTextSaveRef = useRef(null);
  const [textDraft, setTextDraft] = useState(null);

  // ── Load board / initialization ─────────────────────────────────────────────
  useEffect(() => {
    document.documentElement.classList.add('board-canvas-mode', 'board-no-scroll');
    return () => {
      document.documentElement.classList.remove('board-canvas-mode', 'board-no-scroll');
    };
  }, []);

  useEffect(() => {
    if (boardsOnServer) {
      listBoardsRemote().then(setBoards).catch(() => setBoards([]));
      return;
    }
    setBoards(loadBoards());
  }, []);

  useEffect(() => {
    const missing = () => { boardStateRef.current = null; setBoardState(null); loadedBoardIdRef.current = null; setNotFound(true); };
    const requestedId = normalizeBoardId(boardId);
    // A URL without a usable id cannot identify a single board. Previously this silently fell back
    // to the first stored board, which both mislabelled the URL and risked editing the wrong board.
    if (!requestedId) { missing(); return undefined; }
    if (!boardsOnServer) {
      const all = boardsRef.current.length ? boardsRef.current : loadBoards();
      const found = all.find((b) => normalizeBoardId(b.id) === requestedId) || null;
      // A direct URL must pass the same visibility rule as the overview / project panel (canViewBoard):
      // a private board owned by someone else — and not listing this actor as a collaborator — resolves
      // to "not found" instead of opening. Owner, listed collaborator, and public boards still load.
      // Storage is never touched on the blocked path, so the board is not exposed or rewritten.
      if (!found || !canViewBoard(found, actorId)) { missing(); return undefined; }
      setNotFound(false);
      hydrateBoard(found);
      return undefined;
    }
    // โหมด api: เปิดบอร์ดจาก server (บอร์ดที่ไม่มีสิทธิ์เห็น = 404 → ไม่พบบอร์ด)
    // เปลี่ยนบอร์ด / เปลี่ยนผู้ใช้ → ส่งการแก้ที่ค้างของบอร์ดเดิมก่อน แล้วโหลดใหม่ทั้งบอร์ด (สิทธิ์อาจต่างกัน)
    if (remoteTimerRef.current) flushRemote();
    let alive = true;
    loadedBoardIdRef.current = null;
    setLoadError('');
    setNotFound(false);
    getBoardRemote(requestedId)
      .then((found) => { if (alive) { versionRef.current = found.version; setSaveStatus(''); hydrateBoard(found); } })
      .catch((err) => { if (alive) { setLoadError(err.status === 404 ? '' : err.message); missing(); } });
    return () => { alive = false; };
  }, [boardId, actorId]); // eslint-disable-line react-hooks/exhaustive-deps -- hydrateBoard / flushRemote ใช้แค่ ref + setter

  // ใส่บอร์ดที่โหลดมาลง state + รีเซ็ตสถานะแคนวาส (เรียกเมื่อเปิดบอร์ดใหม่เท่านั้น)
  function hydrateBoard(found) {
    // Only re-hydrate transient canvas state when opening a (different) board,
    // not when the same board is saved back during editing.
    if (loadedBoardIdRef.current === found.id) return;
    loadedBoardIdRef.current = found.id;
    clearTimeout(textSaveTimer.current);
    textSaveTimer.current = null;
    pendingTextSaveRef.current = null;
    setTextDraft(null);
    const normalized = {
      ...found,
      items: Array.isArray(found.items) ? found.items : [],
      groups: Array.isArray(found.groups) ? found.groups : [],
      connectors: Array.isArray(found.connectors) ? found.connectors : [],
      viewport: found.viewport && typeof found.viewport === 'object' ? found.viewport : { panX: 0, panY: 0, scale: 1 },
      comments: Array.isArray(found.comments) ? found.comments : [],
      collaborators: Array.isArray(found.collaborators) ? found.collaborators : [],
      updatedAt: new Date().toISOString(),
    };
    boardStateRef.current = normalized;
    setBoardState(normalized);
    lastSavedBoardRef.current = cloneDeep(normalized);
    setSaveError('');
    setBoardTitleEdit(found.title);
    setPanX(found.viewport?.panX ?? 0);
    setPanY(found.viewport?.panY ?? 0);
    setScale(found.viewport?.scale ?? 1);
    setSelectedIds(new Set());
    setUndoStack([]);
    setRedoStack([]);
    undoRef.current = [];
    redoRef.current = [];
    // Transient press/history markers must not survive a board change: a stale marker could swallow the
    // first click on the new board, and a pending snapshot would push the wrong board's history.
    lastPressRef.current = null;
    pendingHistoryRef.current = null;
    setEditingShapeId(null);
    setSpacePan(false);
    setSpaceDragging(false);
    setIsPanning(false);
    setOpenFlyout(null);
    setCurrentTool('select');
    setConnectorFromId(null);
  }

  // ── History (undo/redo) ─────────────────────────────────────────────────────
  // A snapshot is the serialised canvas content; selection, viewport and view state are deliberately
  // excluded so undo only ever reverses content changes.
  const snapshotBoard = useCallback((b) => {
    if (!b) return null;
    // boardId is part of the snapshot so undo can refuse a stale entry from a different board.
    return JSON.stringify({ boardId: b.id, groups: b.groups, items: b.items, connectors: b.connectors });
  }, []);

  // Captured before an interaction mutates the board in place (drag / resize), then pushed on release
  // only if it actually moved. Capturing at pointerdown is what makes the pre-move state recoverable;
  // pushing on release keeps a plain click from adding a no-op undo step.
  const pendingHistoryRef = useRef(null);
  // Content handlers stage the pre-mutation snapshot and transient UI state until storage confirms.
  const pendingMutationRef = useRef(null);

  const pushHistorySnapshot = useCallback((snap) => {
    if (!snap) return;
    undoRef.current = [...undoRef.current, snap].slice(-40);
    redoRef.current = [];
    setUndoStack(undoRef.current);
    setRedoStack([]);
  }, []);

  const recordHistory = useCallback(() => {
    pendingMutationRef.current = {
      snapshot: snapshotBoard(boardStateRef.current),
      selectedIds: new Set(selectedIds),
      currentTool,
      openFlyout,
      activeNoteColor,
      zCounter: zCounterRef.current,
    };
  }, [snapshotBoard, selectedIds, currentTool, openFlyout, activeNoteColor]);

  // Sticky/text editors save on a debounce. Ctrl+Z must cancel that pending write, otherwise the
  // timer fires after the undo and silently re-applies the text that was just undone.
  const cancelPendingTextSave = useCallback(() => {
    clearTimeout(textSaveTimer.current);
    textSaveTimer.current = null;
    pendingTextSaveRef.current = null;
  }, []);
  // ── Persistence ─────────────────────────────────────────────────────────────
  // Always persists the latest board state. Accepts an explicit board so callers
  // never rely on a stale `board` closure. Writing the same open board back does
  // NOT reset transient canvas state (viewport/selection/history are untouched).
  // โหมด api: ส่งบอร์ดล่าสุด (อ่านจาก ref ตอนส่ง — ได้ทุกการแก้ที่สะสมมา) ทีละคำขอ · แก้ระหว่างส่ง = ส่งซ้ำอีกรอบ
  const flushRemote = useCallback(async () => {
    clearTimeout(remoteTimerRef.current);
    remoteTimerRef.current = null;
    const b = boardStateRef.current;
    if (!b || b.canEdit === false || versionRef.current === null) return;
    if (remoteBusyRef.current) { remoteAgainRef.current = true; return; }
    remoteBusyRef.current = true;
    setSaveStatus('saving');
    try {
      const saved = await saveBoardRemote(b, versionRef.current);
      // ระหว่างรออาจสลับไปบอร์ดอื่นแล้ว — ห้ามเอา version ของบอร์ดเก่าไปทับ
      if (boardStateRef.current?.id === b.id) { versionRef.current = saved.version; setSaveStatus('saved'); }
    } catch (err) {
      if (boardStateRef.current?.id === b.id) {
        setSaveStatus(err.status === 409 ? 'conflict' : 'error');
        if (err.status !== 409) setSaveError(`บันทึกไม่สำเร็จ: ${err.message}`);
      }
      remoteAgainRef.current = false;
    } finally {
      remoteBusyRef.current = false;
    }
    if (remoteAgainRef.current) { remoteAgainRef.current = false; flushRemote(); }
  }, []);

  const saveCurrentBoard = useCallback((nextBoard) => {
    const b = nextBoard || boardStateRef.current;
    if (!b || !canEditBoard(boardStateRef.current || b, actorId)) return false;
    if (boardsOnServer) {
      // ถือว่ารับการแก้แล้ว (ผลจริงขึ้นที่ป้ายสถานะ) — หัวบอร์ดในรายการสลับอัปเดตทันที · เนื้อหาส่ง server หลังหยุดแก้ 800ms
      const mutation = pendingMutationRef.current;
      pendingMutationRef.current = null;
      setBoards((prev) => prev.map((bb) => (bb.id === b.id ? { ...bb, title: b.title, updatedAt: b.updatedAt } : bb)));
      lastSavedBoardRef.current = cloneDeep(b);
      if (mutation?.snapshot) pushHistorySnapshot(mutation.snapshot);
      setSaveError('');
      clearTimeout(remoteTimerRef.current);
      remoteTimerRef.current = setTimeout(flushRemote, 800);
      return true;
    }
    const result = updateStoredBoard(b);
    const pendingMutation = pendingMutationRef.current;
    pendingMutationRef.current = null;
    if (!result.ok) {
      if (lastSavedBoardRef.current) setBoard(cloneDeep(lastSavedBoardRef.current));
      if (pendingMutation) {
        setSelectedIds(pendingMutation.selectedIds);
        setCurrentTool(pendingMutation.currentTool);
        setOpenFlyout(pendingMutation.openFlyout);
        setActiveNoteColor(pendingMutation.activeNoteColor);
        zCounterRef.current = pendingMutation.zCounter;
      }
      setSaveError('บันทึกไม่สำเร็จ กรุณาลองอีกครั้ง');
      return false;
    }
    setBoards(result.boards);
    lastSavedBoardRef.current = cloneDeep(b);
    if (pendingMutation?.snapshot) pushHistorySnapshot(pendingMutation.snapshot);
    setSaveError('');
    return true;
  }, [actorId, setBoard, pushHistorySnapshot, flushRemote]);

  // ออกจากหน้าบอร์ดขณะยังมีการแก้ที่รอส่ง → ส่งทันที
  useEffect(() => () => { if (remoteTimerRef.current) flushRemote(); }, [flushRemote]);

  // Commit a fully-formed next board: updates React state and persists to localStorage.
  const commitBoard = useCallback((nextBoard) => {
    if (!nextBoard || !canEditBoard(boardStateRef.current, actorId)) return false;
    if (!saveCurrentBoard(nextBoard)) {
      // Some legacy creation handlers optimistically preview nextBoard before reaching this
      // commit. Roll that preview back when persistence fails.
      if (lastSavedBoardRef.current) setBoard(cloneDeep(lastSavedBoardRef.current));
      setSaveError('บันทึกไม่สำเร็จ กรุณาลองอีกครั้ง');
      return false;
    }
    setBoard(nextBoard);
    return true;
  }, [saveCurrentBoard, actorId, setBoard]);

  // Flush a debounced text edit (sticky/text input) and drop the pending timer. Leaving the board must
  // call this first, otherwise text typed in the last 500ms is silently discarded.
  const flushTextSave = useCallback(() => {
    clearTimeout(textSaveTimer.current);
    const pending = pendingTextSaveRef.current;
    if (!pending) return true;
    const current = boardStateRef.current;
    if (!current || current.id !== pending.boardId) return false;
    const next = touchBoard({ ...current, items: current.items.map((i) => (i.id === pending.itemId ? { ...i, text: pending.text } : i)) });
    if (!commitBoard(next)) {
      setSaveError('บันทึกไม่สำเร็จ กรุณาลองอีกครั้ง ข้อความที่พิมพ์ยังคงอยู่');
      return false;
    }
    pendingTextSaveRef.current = null;
    setTextDraft((draft) => draft?.boardId === pending.boardId && draft?.itemId === pending.itemId ? null : draft);
    return true;
  }, [commitBoard]);

  // ── Exiting the board ───────────────────────────────────────────────────────
  // React Router keeps a monotonically increasing `idx` in history.state, and the state passed to
  // navigate() lives under `usr` (React Router 7). Both shapes are flattened here so a refresh of the
  // board URL never loses the origin stamped by the overview / workspace.
  const readHistoryState = () => {
    let historyState;
    try {
      historyState = window.history.state || {};
    } catch {
      return {};
    }
    if (historyState && typeof historyState === 'object' && historyState.usr && typeof historyState.usr === 'object') {
      return { ...historyState, ...historyState.usr };
    }
    return historyState;
  };

  const resolveExit = useCallback(() => resolveBoardExit({
    origin: entryStateRef.current,
    boardProjectId: boardStateRef.current?.projectId,
    historyState: readHistoryState(),
  }), []);

  useEffect(() => { setExitReason(resolveExit().reason); }, [resolveExit, board, notFound]);

  // Remember why the reader is here. React Router's own state is first (in-app navigation stamped by
  // the overview / workspace), then history.state which survives a refresh of the board URL.
  useEffect(() => {
    const fromRouter = readBoardOrigin(navigationState);
    const fromHistory = readBoardOrigin(readHistoryState());
    entryStateRef.current = fromRouter || fromHistory || null;
    openBoardRef.current = entryStateRef.current;
    setExitReason(resolveBoardExit({
      origin: entryStateRef.current,
      boardProjectId: boardStateRef.current?.projectId,
      historyState: readHistoryState(),
    }).reason);
  }, [navigationState]);

  // Single place every "leave this board" control goes through: flush pending edits, then navigate.
  const leaveBoard = useCallback((fallbackTo = '/boards') => {
    if (!flushTextSave()) return;
    const exit = resolveExit();
    if (exit.to) { navigate(exit.to, { state: exit.passthrough }); return; }
    // A history-backed exit restores the exact previous page (filters included). If that entry is
    // somehow gone, the fallback keeps the user inside the app instead of a dead end.
    if ((readHistoryState().idx ?? 0) > 0) {
      const passthrough = exit.passthrough;
      navigate(-1);
      // Keep the origin on the entry we just returned to, so the next Exit behaves the same way.
      window.setTimeout(() => {
        try {
          if (passthrough) window.history.replaceState({ ...(window.history.state || {}), ...passthrough }, '');
        } catch { /* history state is best-effort */ }
      }, 0);
      return;
    }
    navigate(fallbackTo || '/boards');
  }, [flushTextSave, resolveExit, navigate]);

  // ── Delete board ────────────────────────────────────────────────────────────
  // Deletes exactly this board (never a project or another board) and lands in the same context the
  // Exit button would use. Only the local owner may delete: `isOwnedByActor` compares stored ownerId
  // with the current actor — UI gating for browser-local mock data, not real server-side permission.
  const canDeleteBoard = isOwnedByActor(board, actorId);
  const confirmDeleteBoard = useCallback(async () => {
    const current = boardStateRef.current;
    if (!current || !isOwnedByActor(current, actorId)) { setDeleteModalOpen(false); return; }
    if (!flushTextSave()) return;
    const destination = resolveBoardDeleteDestination({
      origin: entryStateRef.current,
      boardProjectId: current.projectId,
    });
    // โหมด api: ไม่ต้องส่งการแก้ที่ค้างของบอร์ดที่กำลังจะลบ
    clearTimeout(remoteTimerRef.current);
    remoteTimerRef.current = null;
    const deletion = await deleteBoardAnywhere(current.id, actorId);
    if (!deletion.ok) { setSaveError(deletion.error ? `ลบบอร์ดไม่สำเร็จ: ${deletion.error}` : 'ลบบอร์ดไม่สำเร็จ กรุณาลองอีกครั้ง'); return; }
    if (deletion.removed) setBoards((prev) => deletion.boards || prev.filter((entry) => entry.id !== current.id));
    loadedBoardIdRef.current = null;
    setDeleteModalOpen(false);
    setShareModalOpen(false);
    setBoard(null);
    navigate(destination.to, { state: destination.passthrough });
  }, [flushTextSave, navigate, actorId, setBoard]);

  // Guard the modal openers too: a non-owner must never even see the confirmation dialog.
  const openDeleteModal = useCallback(() => { if (canDeleteBoard) setDeleteModalOpen(true); }, [canDeleteBoard]);

  // ── History (undo / redo) ───────────────────────────────────────────────────
  // Reads/writes the refs so consecutive keyboard presses always advance one step, and applies the
  // restored content in a single state update so React never re-saves the pre-undo board.
  const applySnapshot = useCallback((snapshot) => {
    const b = boardStateRef.current;
    if (!b || !canEditBoard(b, actorId)) return false;
    let restored;
    try { restored = JSON.parse(snapshot); } catch { return false; }
    // History is scoped to the open board: never let a stale snapshot from another board be applied.
    if (restored.boardId && String(restored.boardId) !== String(b.id)) return false;
    const pendingText = pendingTextSaveRef.current;
    const next = touchBoard({ ...b, groups: restored.groups || [], items: restored.items || [], connectors: restored.connectors || [] });
    if (!saveCurrentBoard(next)) return false;
    cancelPendingTextSave();
    if (pendingText) setTextDraft((draft) => draft?.boardId === pendingText.boardId && draft?.itemId === pendingText.itemId ? null : draft);
    setEditingShapeId(null);
    setBoard(next);
    setSelectedIds(new Set());
    return true;
  }, [cancelPendingTextSave, saveCurrentBoard, setBoard, actorId]);

  const undo = useCallback(() => {
    if (!canEditBoard(boardStateRef.current, actorId) || undoRef.current.length === 0) return;
    const snapshot = undoRef.current[undoRef.current.length - 1];
    const current = snapshotBoard(boardStateRef.current);
    if (!applySnapshot(snapshot)) return;
    undoRef.current = undoRef.current.slice(0, -1);
    if (current) redoRef.current = [...redoRef.current, current];
    setUndoStack(undoRef.current);
    setRedoStack(redoRef.current);
  }, [applySnapshot, snapshotBoard, actorId]);

  const redo = useCallback(() => {
    if (!canEditBoard(boardStateRef.current, actorId) || redoRef.current.length === 0) return;
    const snapshot = redoRef.current[redoRef.current.length - 1];
    const current = snapshotBoard(boardStateRef.current);
    if (!applySnapshot(snapshot)) return;
    redoRef.current = redoRef.current.slice(0, -1);
    if (current) undoRef.current = [...undoRef.current, current];
    setRedoStack(redoRef.current);
    setUndoStack(undoRef.current);
  }, [applySnapshot, snapshotBoard, actorId]);

  // ── Object creation helpers ─────────────────────────────────────────────────
  const viewportCenterWorld = useCallback(() => {
    if (!boardRef.current) return { x: 0, y: 0 };
    const r = boardRef.current.getBoundingClientRect();
    return screenToWorld(panX, panY, scale, r, r.left + r.width / 2, r.top + r.height / 2);
  }, [panX, panY, scale]);

  const addStickyNote = useCallback((color = 'yellow', wide = false) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    recordHistory();
    setActiveNoteColor(color);
    setOpenFlyout(null);
    if (!board) return;
    const center = viewportCenterWorld();
    const jitter = () => Math.round((Math.random() - 0.5) * 50);
    const size = defaultStickySize(wide);
    const item = newItem('sticky', {
      x: Math.round(center.x - size.width / 2 + jitter()),
      y: Math.round(center.y - size.height / 2 + jitter()),
      width: size.width, height: size.height, color,
      zIndex: ++zCounterRef.current,
    });
    setBoard((prev) => touchBoard({ ...prev, items: [...prev.items, item] }));
    setSelectedIds(new Set([item.id]));
    setCurrentTool('select');
    commitBoard(touchBoard({ ...boardStateRef.current, items: [...board.items, item] }));
  }, [board, viewportCenterWorld, recordHistory, commitBoard, setBoard]);

  const addStickyNoteAt = useCallback((x, y, color, wide = false) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!board) return;
    recordHistory();
    const size = defaultStickySize(wide);
    const item = newItem('sticky', { x: Math.round(x), y: Math.round(y), width: size.width, height: size.height, color, zIndex: ++zCounterRef.current });
    setBoard((prev) => touchBoard({ ...prev, items: [...prev.items, item] }));
    setSelectedIds(new Set([item.id]));
    setCurrentTool('select');
    commitBoard(touchBoard({ ...boardStateRef.current, items: [...board.items, item] }));
  }, [board, recordHistory, commitBoard, setBoard]);

  const addTextItem = useCallback((variant = 'body') => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    recordHistory();
    setOpenFlyout(null);
    if (!board) return;
    const center = viewportCenterWorld();
    const item = newItem('text', {
      x: Math.round(center.x - 130), y: Math.round(center.y - 30),
      width: variant === 'heading' ? 300 : 240, height: variant === 'heading' ? 56 : 80, variant,
      zIndex: ++zCounterRef.current,
    });
    setBoard((prev) => touchBoard({ ...prev, items: [...prev.items, item] }));
    setSelectedIds(new Set([item.id]));
    setCurrentTool('select');
    commitBoard(touchBoard({ ...boardStateRef.current, items: [...board.items, item] }));
  }, [board, viewportCenterWorld, recordHistory, commitBoard, setBoard]);

  const addShapeItem = useCallback((shapeType) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    recordHistory();
    setOpenFlyout(null);
    if (!board) return;
    const center = viewportCenterWorld();
    // Flowchart silhouettes carry a natural aspect (a diamond must not be a wide box), so the item is
    // created at the shape's own proportions instead of one fixed rectangle for everything.
    const { width, height } = defaultShapeSize(shapeType);
    const item = newItem('shape', {
      x: Math.round(center.x - width / 2), y: Math.round(center.y - height / 2),
      width, height, shapeType,
      text: '', zIndex: ++zCounterRef.current,
    });
    setBoard((prev) => touchBoard({ ...prev, items: [...prev.items, item] }));
    setSelectedIds(new Set([item.id]));
    setCurrentTool('select');
    commitBoard(touchBoard({ ...boardStateRef.current, items: [...board.items, item] }));
  }, [board, viewportCenterWorld, recordHistory, commitBoard, setBoard]);

  const addStickerItem = useCallback((stickerName) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    recordHistory();
    setOpenFlyout(null);
    if (!board) return;
    const center = viewportCenterWorld();
    const item = newItem('sticker', { x: Math.round(center.x - 36), y: Math.round(center.y - 36), width: 72, height: 72, stickerName, zIndex: ++zCounterRef.current });
    setBoard((prev) => touchBoard({ ...prev, items: [...prev.items, item] }));
    setSelectedIds(new Set([item.id]));
    setCurrentTool('select');
    commitBoard(touchBoard({ ...boardStateRef.current, items: [...board.items, item] }));
  }, [board, viewportCenterWorld, recordHistory, commitBoard, setBoard]);

  const addCommentPin = useCallback((wx, wy) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return false;
    if (!board) return false;
    recordHistory();
    const item = newItem('commentPin', { x: Math.round(wx - 16), y: Math.round(wy - 16), width: 32, height: 32, text: 'ความคิดเห็นที่ปักหมุด', zIndex: ++zCounterRef.current });
    const next = touchBoard({ ...boardStateRef.current, items: [...boardStateRef.current.items, item] });
    if (!commitBoard(next)) return false;
    setSelectedIds(new Set([item.id]));
    setCurrentTool('select');
    setRightDrawerMode('comments');
    return true;
  }, [board, recordHistory, commitBoard]);

  const createGroupFrame = useCallback(() => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    recordHistory();
    setOpenFlyout(null);
    if (!board) return;
    const selItems = board.items.filter((i) => selectedIds.has(i.id));
    let gx, gy, gw, gh;
    if (selItems.length > 0) {
      const minX = Math.min(...selItems.map((i) => i.x));
      const minY = Math.min(...selItems.map((i) => i.y));
      const maxX = Math.max(...selItems.map((i) => i.x + i.width));
      const maxY = Math.max(...selItems.map((i) => i.y + i.height));
      gx = minX - 24; gy = minY - 52; gw = (maxX - minX) + 48; gh = (maxY - minY) + 76;
    } else {
      const center = viewportCenterWorld();
      gx = center.x - 230; gy = center.y - 170; gw = 460; gh = 340;
    }
    const grp = newGroup({ x: Math.round(gx), y: Math.round(gy), width: Math.round(gw), height: Math.round(gh) });
    setBoard((prev) => touchBoard({ ...prev, groups: [...prev.groups, grp] }));
    setSelectedIds(new Set([grp.id]));
    setCurrentTool('select');
    commitBoard(touchBoard({ ...boardStateRef.current, groups: [...board.groups, grp] }));
  }, [board, selectedIds, viewportCenterWorld, recordHistory, commitBoard, setBoard]);

  const insertEmptyFramework = useCallback((kind) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    recordHistory();
    setOpenFlyout(null);
    if (!board) return;
    const center = viewportCenterWorld();
    const nextGroups = [...board.groups];
    let groupIdCounter = 0;
    const grpId = () => `grp-${Date.now()}-${groupIdCounter++}`;
    if (kind === '2x2') {
      const titles = ['Quadrant 1', 'Quadrant 2', 'Quadrant 3', 'Quadrant 4'];
      const offsets = [[-370, -270], [10, -270], [-370, 10], [10, 10]];
      offsets.forEach(([ox, oy], idx) => {
        nextGroups.push(newGroup({ id: `${grpId()}-${idx}`, title: titles[idx], x: Math.round(center.x + ox), y: Math.round(center.y + oy), width: 360, height: 260 }));
      });
    } else if (kind === 'strip') {
      ['Phase 1', 'Phase 2', 'Phase 3'].forEach((t, idx) => {
        nextGroups.push(newGroup({ id: `${grpId()}-${idx}`, title: t, x: Math.round(center.x - 555 + idx * 380), y: Math.round(center.y - 180), width: 360, height: 360 }));
      });
    }
    setBoard((prev) => touchBoard({ ...prev, groups: nextGroups }));
    commitBoard(touchBoard({ ...boardStateRef.current, groups: nextGroups }));
  }, [board, viewportCenterWorld, recordHistory, commitBoard, setBoard]);

  // ── Selection / transform actions ───────────────────────────────────────────
  const selectOnly = useCallback((id) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    setSelectedIds(new Set([id]));
  }, []);

  // Shift-click toggles one object against a copy of the current selection (no in-place mutation).
  const toggleSelected = useCallback((id) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  // Marquee add/replace. A plain drag replaces the selection; Shift adds/removes within the box.
  const setMarqueeSelection = useCallback((hitIds, additive) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    setSelectedIds((prev) => {
      const next = additive ? new Set(prev) : new Set();
      hitIds.forEach((id) => { if (additive && prev.has(id)) next.delete(id); else next.add(id); });
      return next;
    });
  }, []);

  const recolorSelected = useCallback((color) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!board) return;
    const stickySelected = board.items.filter((i) => selectedIds.has(i.id) && i.type === 'sticky');
    if (!stickySelected.length) return;
    recordHistory();
    setBoard((prev) => touchBoard({ ...prev, items: prev.items.map((i) => (selectedIds.has(i.id) && i.type === 'sticky') ? { ...i, color } : i) }));
    setActiveNoteColor(color);
    commitBoard(touchBoard({ ...boardStateRef.current, items: board.items.map((i) => (selectedIds.has(i.id) && i.type === 'sticky') ? { ...i, color } : i) }));
  }, [board, selectedIds, recordHistory, commitBoard, setBoard]);

  const duplicateSelected = useCallback(() => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!board || selectedIds.size === 0) return;
    recordHistory();
    const copies = board.items.filter((i) => selectedIds.has(i.id)).map((orig) => {
      const copy = cloneDeep(orig); copy.id = genId(); copy.x += 28; copy.y += 28; copy.zIndex = ++zCounterRef.current; return copy;
    });
    setBoard((prev) => touchBoard({ ...prev, items: [...prev.items, ...copies] }));
    setSelectedIds(new Set(copies.map((c) => c.id)));
    commitBoard(touchBoard({ ...boardStateRef.current, items: [...board.items, ...copies] }));
  }, [board, selectedIds, recordHistory, commitBoard, setBoard]);

  const bringSelectedToFront = useCallback(() => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!board || selectedIds.size === 0) return;
    recordHistory();
    setBoard((prev) => touchBoard({ ...prev, items: prev.items.map((i) => (selectedIds.has(i.id) ? { ...i, zIndex: ++zCounterRef.current } : i)) }));
    commitBoard(touchBoard({ ...boardStateRef.current, items: board.items.map((i) => (selectedIds.has(i.id) ? { ...i, zIndex: ++zCounterRef.current } : i)) }));
  }, [board, selectedIds, recordHistory, commitBoard, setBoard]);

  const deleteSelected = useCallback(() => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!board || selectedIds.size === 0) return;
    recordHistory();
    const ids = selectedIds;
    const next = touchBoard({
      ...board,
      items: board.items.filter((i) => !ids.has(i.id)),
      groups: board.groups.filter((g) => !ids.has(g.id)),
      // A connector is deleted when it is itself selected, or when either end is removed.
      connectors: (board.connectors || []).filter((c) => !ids.has(c.id) && !ids.has(c.fromId) && !ids.has(c.toId)),
    });
    if (!saveCurrentBoard(next)) return;
    setBoard(next);
    setSelectedIds(new Set());
  }, [board, selectedIds, recordHistory, saveCurrentBoard, setBoard]);

  const deleteSingleItem = useCallback((id) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!board) return;
    recordHistory();
    setBoard((prev) => touchBoard({ ...prev, items: prev.items.filter((i) => i.id !== id), connectors: prev.connectors.filter((c) => c.fromId !== id && c.toId !== id) }));
    setSelectedIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
    commitBoard(touchBoard({ ...boardStateRef.current, items: board.items.filter((i) => i.id !== id), connectors: board.connectors.filter((c) => c.fromId !== id && c.toId !== id) }));
  }, [board, recordHistory, commitBoard, setBoard]);

  const autoArrangeSelectedGrid = useCallback(() => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!board) return;
    const targets = selectedIds.size > 0 ? board.items.filter((i) => selectedIds.has(i.id)) : board.items.filter((i) => i.type === 'sticky');
    if (targets.length < 2) return;
    recordHistory();
    const startX = Math.min(...targets.map((t) => t.x));
    const startY = Math.min(...targets.map((t) => t.y));
    const cols = Math.ceil(Math.sqrt(targets.length));
    setBoard((prev) => touchBoard({ ...prev, items: prev.items.map((item) => {
      if (!selectedIds.has(item.id)) return item;
      const idx = targets.indexOf(item); const col = idx % cols; const row = Math.floor(idx / cols);
      return { ...item, x: startX + col * (item.width + 24), y: startY + row * (item.height + 24) };
    })}));
    commitBoard(touchBoard({ ...boardStateRef.current, items: board.items.map((item) => {
      if (!selectedIds.has(item.id)) return item;
      const idx = targets.indexOf(item); const col = idx % cols; const row = Math.floor(idx / cols);
      return { ...item, x: startX + col * (item.width + 24), y: startY + row * (item.height + 24) };
    })}));
  }, [board, selectedIds, recordHistory, commitBoard, setBoard]);

  // ── Connector mode ──────────────────────────────────────────────────────────
  // `connectorFromId` is the shape a connector starts from (toolbar mode). `quickConnect` carries the
  // direction the user picked on the quick-connect arrow; while it is set, the next shape click is the
  // target and the connector is created immediately.
  const [quickConnect, setQuickConnect] = useState(null);
  const [pendingConnectorKind, setPendingConnectorKind] = useState('elbowArrow');

  const startConnectorMode = useCallback((kind = 'elbowArrow') => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    setOpenFlyout(null);
    setCurrentTool('connect');
    setConnectorFromId(null);
    setQuickConnect(null);
    setPendingConnectorKind(CONNECTOR_KINDS[kind] ? kind : 'elbowArrow');
  }, []);
  const cancelConnectorMode = useCallback(() => {
    setConnectorFromId(null);
    setQuickConnect(null);
    if (currentTool === 'connect') setCurrentTool('select');
  }, [currentTool]);

  // Reusing a pair with an elbow tool updates its route without stacking a second hit area.
  const createConnectorBetween = useCallback((fromId, toId, kind = 'elbowArrow', direction = null) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return false;
    if (!fromId || !toId || fromId === toId) return false;
    const current = boardStateRef.current;
    if (!current) return false;
    const connectors = current.connectors || [];
    const existing = connectors.find((c) => (
      (c.fromId === fromId && c.toId === toId) || (c.fromId === toId && c.toId === fromId)
    ));
    if (existing && (CONNECTOR_KINDS[kind]?.route !== 'elbow' || existing.kind === kind)) return false;

    recordHistory();
    const conn = {
      ...(existing || newConnector()),
      fromId, toId, kind: CONNECTOR_KINDS[kind] ? kind : 'elbowArrow',
    };
    if (direction) conn.direction = direction;
    const next = touchBoard({
      ...current,
      connectors: existing ? connectors.map((c) => c === existing ? conn : c) : [...connectors, conn],
    });
    if (!saveCurrentBoard(next)) return false;
    setBoard(next);
    return true;
  }, [recordHistory, saveCurrentBoard, setBoard]);

  const handleConnectorObjectClick = useCallback((id) => {
    // Quick Connect: the source is already chosen and the direction arrow was clicked, so this click
    // only ever picks a target (never starts a drag or opens a text editor).
    if (quickConnect) {
      if (id === quickConnect.fromId) return;
      if (!createConnectorBetween(quickConnect.fromId, id, quickConnect.kind, quickConnect.direction)) return;
      setQuickConnect(null);
      setConnectorFromId(null);
      setCurrentTool('select');
      return;
    }
    if (!connectorFromId) { setConnectorFromId(id); return; }
    if (connectorFromId !== id) {
      if (!createConnectorBetween(connectorFromId, id, pendingConnectorKind)) return;
      setConnectorFromId(null);
      setCurrentTool('select');
    }
  }, [quickConnect, connectorFromId, pendingConnectorKind, createConnectorBetween]);

  // Clicking a quick-connect arrow arms the target step. Selecting the same arrow again cancels.
  const startQuickConnect = useCallback((fromId, direction, kind = 'elbowArrow') => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    setOpenFlyout(null);
    setCurrentTool('connect');
    setConnectorFromId(null);
    setQuickConnect((prev) => (prev && prev.fromId === fromId && prev.direction === direction ? null : { fromId, direction, kind }));
  }, []);

  // ── Viewport / zoom / pan ───────────────────────────────────────────────────
  const applyTransform = useCallback((nextPanX, nextPanY, nextScale) => {
    setPanX(nextPanX); setPanY(nextPanY); setScale(nextScale);
    if (board) {
      const next = { ...boardStateRef.current, viewport: { panX: nextPanX, panY: nextPanY, scale: nextScale } };
      if (saveCurrentBoard(next)) setBoard(next);
    }
  }, [board, saveCurrentBoard, setBoard]);

  const zoomAt = useCallback((nextScale, cx, cy) => {
    if (!boardRef.current) return;
    const r = boardRef.current.getBoundingClientRect();
    const clamped = Math.min(2.2, Math.max(0.3, +nextScale.toFixed(2)));
    const ox = cx - r.left, oy = cy - r.top;
    const wx = (ox - panX) / scale, wy = (oy - panY) / scale;
    applyTransform(ox - wx * clamped, oy - wy * clamped, clamped);
  }, [panX, panY, scale, applyTransform]);

  const zoomBy = useCallback((delta) => {
    if (!boardRef.current) return;
    const r = boardRef.current.getBoundingClientRect();
    zoomAt(scale + delta, r.left + r.width / 2, r.top + r.height / 2);
  }, [scale, zoomAt]);

  const resetZoom = useCallback(() => applyTransform(0, 0, 1), [applyTransform]);

  const fitToScreen = useCallback(() => {
    if (!board || !boardRef.current) return;
    const all = [...board.items, ...board.groups];
    if (!all.length) { resetZoom(); return; }
    const minX = Math.min(...all.map((i) => i.x)); const minY = Math.min(...all.map((i) => i.y));
    const maxX = Math.max(...all.map((i) => i.x + i.width)); const maxY = Math.max(...all.map((i) => i.y + i.height));
    const r = boardRef.current.getBoundingClientRect();
    const cw = Math.max(1, maxX - minX), ch = Math.max(1, maxY - minY);
    const nextScale = +Math.min(1.2, Math.max(0.35, Math.min((r.width - 180) / cw, (r.height - 180) / ch))).toFixed(2);
    const nextPanX = (r.width - cw * nextScale) / 2 - minX * nextScale;
    const nextPanY = (r.height - ch * nextScale) / 2 - minY * nextScale;
    applyTransform(nextPanX, nextPanY, nextScale);
  }, [board, applyTransform, resetZoom]);

  // ── Pointer engine ──────────────────────────────────────────────────────────
  // Armed-state snapshot for a stroke: captured at pointerdown so changing a setting mid-stroke can
  // never retroactively alter the stroke being drawn (settings apply to the *next* stroke).
  const currentPenSettings = useCallback(() => ({ color: penColor, width: penWidth, style: penStyle }), [penColor, penWidth, penStyle]);

  // Begins a freehand stroke at the pointer's exact position. Shared by the canvas and by the pen
  // flyout (a press on the flyout's blank area closes it and starts drawing there), so the stroke
  // always starts under the cursor instead of being swallowed by the panel.
  const startDrawStroke = useCallback((e) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    const vp = boardRef.current; if (!vp) return;
    const r = vp.getBoundingClientRect();
    const wpt = screenToWorld(panX, panY, scale, r, e.clientX, e.clientY);
    interaction.current = {
      type: 'draw',
      pointerId: e.pointerId,
      // Seed with the press point only; pointermove appends smoothed samples.
      points: [[Math.round(wpt.x), Math.round(wpt.y)]],
      pen: currentPenSettings(),
      recognized: null,
      recognitionTimer: null,
      lastPoint: [Math.round(wpt.x), Math.round(wpt.y)],
    };
  }, [panX, panY, scale, currentPenSettings]);

  const onViewportPointerDown = useCallback((e) => {
    const active = interaction.current;
    // Pointer Events are the primary input path. Ignore their compatibility mouse event, and
    // never replace an in-progress gesture with a second pointer's pointerdown.
    if (e.type === 'mousedown' && active?.pointerId !== undefined) return;
    if (active && active.pointerId !== e.pointerId) return;
    if (e.button !== 0) return;
    if (!canEditBoard(boardStateRef.current, actorIdRef.current) && !spacePan && currentTool !== 'pan') return;
    const vp = boardRef.current; if (!vp) return;
    vp.focus({ preventScroll: true });
    const r = vp.getBoundingClientRect();

    // Spacebar-held pan wins over every tool, exactly like a desktop design app: dragging moves the
    // canvas and no object is selected or drawn until Space is released.
    if (spacePan) {
      setNavDropdownOpen(false);
      interaction.current = { type: 'pan', pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, px: panX, py: panY, scale };
      setSpaceDragging(true);
      return;
    }

    // Drawing must start even when the press lands on an existing object: the whole canvas is the
    // drawing surface while the pencil is armed, so a second stroke over a previous drawing is normal.
    // (Bailing out here for `.board-canvas-item` was what made the pencil appear to need re-activation.)
    if (currentTool === 'draw') {
      // The settings flyout is closed as soon as ink starts, but the pencil itself stays armed so the
      // next stroke works immediately. Closing here (not on tool select) keeps the controls available.
      setOpenFlyout(null);
      setNavDropdownOpen(false);
      startDrawStroke(e);
      return;
    }

    // If the press landed on a canvas item or a connector, let that object's own handler take over
    // (avoid starting a marquee — or clearing the selection — from the native viewport listener).
    if (e.target && e.target.closest && e.target.closest('.board-canvas-item, .board-connector') && currentTool !== 'eraser') return;
    // An empty-canvas press breaks the pointerdown/mousedown dedupe pair: without this, the first press
    // on an item at the same coordinates after any empty click is swallowed as a "duplicate".
    lastPressRef.current = null;
    // A press on empty canvas while waiting for a connection target cancels the pending connection.
    if (quickConnect || connectorFromId) { cancelConnectorMode(); return; }
    setOpenFlyout(null); setNavDropdownOpen(false);

    if (currentTool === 'pan') {
      interaction.current = { type: 'pan', pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, px: panX, py: panY, scale };
      // The grabbing cursor comes from the `is-panning` class so releasing outside the viewport always
      // clears it (an inline style used to stay stuck).
      setIsPanning(true);
      return;
    }

    const wpt = screenToWorld(panX, panY, scale, r, e.clientX, e.clientY);

    if (currentTool === 'comment') {
      // Drawer/tool transitions are part of the pin transaction, not a side effect of a failed save.
      addCommentPin(wpt.x, wpt.y);
      return;
    }

    if (currentTool === 'eraser') {
      e.preventDefault();
      pendingHistoryRef.current = snapshotBoard(boardStateRef.current);
      interaction.current = { type: 'erase', pointerId: e.pointerId, prevX: wpt.x, prevY: wpt.y, selectionBefore: new Set(selectedIds) };
      const source = cloneDeep(boardStateRef.current);
      const { changed, items: nextItems } = eraseStrokesAtPoint(source?.items || [], wpt.x, wpt.y, {
        radius: 12 / scale,
        wholeObject: Boolean(e.shiftKey),
      });
      if (changed) {
        const next = touchBoard({ ...source, items: nextItems });
        interaction.current.before = source;
        setBoard(next);
      }
      return;
    }

    if (currentTool === 'group') {
      interaction.current = { type: 'draw-group', pointerId: e.pointerId, selectionBefore: new Set(selectedIds), sx: e.clientX, sy: e.clientY, wx: wpt.x, wy: wpt.y, ex: wpt.x, ey: wpt.y };
      const box = document.getElementById('marqueeBox');
      if (box) { box.style.left = `${e.clientX - r.left}px`; box.style.top = `${e.clientY - r.top}px`; box.style.width = '0px'; box.style.height = '0px'; box.classList.remove('hidden'); }
      return;
    }

    if (!e.shiftKey) setSelectedIds(new Set());
    interaction.current = { type: 'marquee', pointerId: e.pointerId, selectionBefore: new Set(selectedIds), sx: e.clientX, sy: e.clientY, wx: wpt.x, wy: wpt.y };
    const box = document.getElementById('marqueeBox');
    if (box) { box.style.left = `${e.clientX - r.left}px`; box.style.top = `${e.clientY - r.top}px`; box.style.width = '0px'; box.style.height = '0px'; box.classList.remove('hidden'); }
  }, [currentTool, panX, panY, scale, addCommentPin, spacePan, startDrawStroke, quickConnect, connectorFromId, cancelConnectorMode, snapshotBoard, setBoard, selectedIds]);

  // Stickies need both pointerdown and mousedown (their textarea stops pointerdown), so one physical
  // press reaches this handler twice — once per event type. The pair is collapsed by remembering the
  // previous press and ignoring an immediate repeat at the same spot on the same object. The marker
  // resets on the next press, never on a timer: a slow mousedown must not let a Shift-toggle run twice
  // and cancel itself out.
  const lastPressRef = useRef(null);
  const onItemPointerDown = useCallback((e, id) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    const pressKey = `${e.clientX},${e.clientY},${id}`;
    if (lastPressRef.current === pressKey) { lastPressRef.current = null; return; }
    lastPressRef.current = pressKey;
    // With Space held the viewport's own handler turns this press into a pan, so let the event bubble
    // instead of stopping it here. Same for pan/draw tools, which own the whole surface.
    if (spacePan || currentTool === 'pan' || currentTool === 'draw' || currentTool === 'eraser') return;
    e.stopPropagation();
    if (currentTool === 'connect') { handleConnectorObjectClick(id); return; }
    const vp = boardRef.current; const r = vp ? vp.getBoundingClientRect() : { left: 0, top: 0 };
    const wpt = screenToWorld(panX, panY, scale, r, e.clientX, e.clientY);
    const selectionBefore = new Set(selectedIds);
    const starts = new Map();
    const b = board;
    // targetIds computed synchronously: setSelectedIds is async, so selectedIds
    // would still be stale here and `starts` would end up empty.
    let targetIds: string[];
    // A plain click selects exactly this object (never whatever was selected before); Shift is the
    // only gesture that adds/removes from the existing selection.
    if (e.shiftKey) {
      const next = new Set(selectedIds);
      if (next.has(id)) next.delete(id); else next.add(id);
      setSelectedIds(next);
      targetIds = [...next];
    } else {
      setSelectedIds(new Set([id]));
      targetIds = [id];
    }
    targetIds.forEach((targetId) => {
      const item = b.items.find((i) => i.id === targetId);
      if (item) starts.set(targetId, { x: item.x, y: item.y });
    });
    // Snapshot before the drag mutates item positions in place. Without this the pre-move state was
    // never on the undo stack, so Ctrl+Z after a move did nothing (the move was already "the past").
    // It is pushed on release, only when the pointer actually moved.
    pendingHistoryRef.current = snapshotBoard(b);
    interaction.current = { type: 'dragItems', pointerId: e.pointerId, moved: false, wx: wpt.x, wy: wpt.y, starts, selectionBefore };
  }, [currentTool, selectedIds, board, panX, panY, scale, handleConnectorObjectClick, spacePan, snapshotBoard]);

  const onGroupPointerDown = useCallback((e, id) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (spacePan || currentTool === 'pan' || currentTool === 'draw' || currentTool === 'eraser') return;
    e.stopPropagation();
    if (currentTool === 'connect') { handleConnectorObjectClick(id); return; }
    const selectionBefore = new Set(selectedIds);
    // Clicking the frame selects the frame and nothing else: children are dragged with it but are not
    // themselves part of the selection (previously a leftover child could stay selected alongside it).
    if (e.shiftKey) toggleSelected(id); else selectOnly(id);
    const b = board; const grp = b.groups.find((g) => g.id === id); if (!grp) return;
    const vp = boardRef.current; const r = vp ? vp.getBoundingClientRect() : { left: 0, top: 0 };
    const wpt = screenToWorld(panX, panY, scale, r, e.clientX, e.clientY);
    const childStarts = new Map();
    b.items.forEach((i) => {
      const cx = i.x + i.width / 2, cy = i.y + i.height / 2;
      if (cx >= grp.x && cx <= grp.x + grp.width && cy >= grp.y && cy <= grp.y + grp.height) childStarts.set(i.id, { x: i.x, y: i.y });
    });
    // Same reason as item drag: the group and its children are mutated in place during the move.
    pendingHistoryRef.current = snapshotBoard(b);
    interaction.current = { type: 'dragGroup', pointerId: e.pointerId, moved: false, id, wx: wpt.x, wy: wpt.y, gStart: { x: grp.x, y: grp.y }, childStarts, selectionBefore };
  }, [currentTool, selectedIds, board, panX, panY, scale, handleConnectorObjectClick, spacePan, selectOnly, toggleSelected, snapshotBoard]);

  const onResizePointerDown = useCallback((e, kind, id) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    e.stopPropagation();
    const b = board; const obj = kind === 'group' ? b.groups.find((g) => g.id === id) : b.items.find((i) => i.id === id);
    if (!obj) return;
    // Resize mutates width/height in place, so the pre-resize geometry has to be snapshotted first.
    pendingHistoryRef.current = snapshotBoard(b);
    const vp = boardRef.current; const r = vp ? vp.getBoundingClientRect() : { left: 0, top: 0 };
    const wpt = screenToWorld(panX, panY, scale, r, e.clientX, e.clientY);
    interaction.current = { type: 'resize', pointerId: e.pointerId, selectionBefore: new Set(selectedIds), kind, id, wx: wpt.x, wy: wpt.y, sw: obj.width, sh: obj.height, isShape: obj.type === 'shape' };
  }, [board, panX, panY, scale, snapshotBoard, selectedIds]);

  const resizeObject = useCallback((dx, dy, lockAspectRatio) => {
    const { kind, id, sw, sh } = interaction.current;
    const nextBoard = cloneDeep(board);
    const obj = kind === 'group' ? nextBoard.groups.find((g) => g.id === id) : nextBoard.items.find((item) => item.id === id);
    if (!obj) return;

    const minSize = 48;
    if (lockAspectRatio && obj.type === 'shape' && sw > 0 && sh > 0) {
      // Project the pointer delta onto the starting diagonal and clamp both dimensions together.
      const projectedScale = 1 + (dx * sw + dy * sh) / (sw * sw + sh * sh);
      const resizeScale = Math.max(projectedScale, minSize / Math.min(sw, sh));
      obj.width = sw * resizeScale;
      obj.height = sh * resizeScale;
    } else {
      obj.width = Math.max(minSize, Math.round(sw + dx));
      obj.height = Math.max(minSize, Math.round(sh + dy));
    }
    setBoard(nextBoard);
  }, [board, setBoard]);

  const onResizeModifierChange = useCallback((e) => {
    const resize = interaction.current;
    if (e.key === 'Shift' && !e.repeat && resize?.type === 'resize' && resize.isShape && resize.delta) {
      resizeObject(resize.delta.x, resize.delta.y, e.shiftKey);
    }
  }, [resizeObject]);

  const onWindowPointerMove = useCallback((e) => {
    if (!interaction.current) return;
    if (interaction.current.pointerId !== e.pointerId) return;
    if (!canEditBoard(boardStateRef.current, actorIdRef.current) && interaction.current.type !== 'pan') {
      if (interaction.current.recognitionTimer) clearTimeout(interaction.current.recognitionTimer);
      interaction.current = null; pendingHistoryRef.current = null; return;
    }
    const b = board; if (!b) return;
    const vp = boardRef.current; const r = vp ? vp.getBoundingClientRect() : { left: 0, top: 0 };
    const wpt = screenToWorld(panX, panY, scale, r, e.clientX, e.clientY);

    if (interaction.current.type === 'pan') {
      applyTransform(interaction.current.px + (e.clientX - interaction.current.sx), interaction.current.py + (e.clientY - interaction.current.sy), scale);
      return;
    }
    if (interaction.current.type === 'draw') {
      // Smooth the *accumulated* samples, not just the newest one, so the preview follows the same
      // path the final stroke will. Smoothing twice (preview and commit) is deterministic.
      const draw = interaction.current;
      if (draw.recognitionTimer) clearTimeout(draw.recognitionTimer);
      const nextPoint = [Math.round(wpt.x), Math.round(wpt.y)];
      draw.points.push(nextPoint);
      // Moving on after a preview cancels it; a new pause can independently qualify again.
      draw.recognized = null;
      draw.lastPoint = nextPoint;
      const pts = smoothPoints(draw.points, SMOOTHING_DEFAULT);
      const d = toStrokePath(pts);
      draw.recognitionTimer = setTimeout(() => {
        if (interaction.current !== draw) return;
        const candidate = recognizeHeldShape(smoothPoints(draw.points, SMOOTHING_DEFAULT));
        if (!candidate) return;
        draw.recognized = candidate;
        const live = document.getElementById('liveDrawLayer');
        if (live) {
          const pen = draw.pen;
          const style = resolvePenStyle(pen.style);
          const width = penRenderWidth(pen.style, pen.width);
          live.innerHTML = `<path d="${candidate.path}" fill="none" stroke="${pen.color}" stroke-width="${width}" stroke-linecap="${style.linecap}" stroke-linejoin="${style.linejoin}"/>`;
        }
      }, 600);
      const layer = document.getElementById('liveDrawLayer');
      if (layer) {
        // The preview uses the settings captured at pointerdown, so it matches the saved stroke
        // exactly (colour, thickness, tip) even if the user tweaks a setting mid-stroke.
        const pen = interaction.current.pen;
        const style = resolvePenStyle(pen.style);
        const strokeWidth = penRenderWidth(pen.style, pen.width);
        layer.innerHTML = `<path d="${d}" fill="none" stroke="${pen.color}" stroke-width="${strokeWidth}" stroke-linecap="${style.linecap}" stroke-linejoin="${style.linejoin}"${penDashArray(pen.style, strokeWidth) ? ` stroke-dasharray="${penDashArray(pen.style, strokeWidth)}"` : ''}${style.opacity !== undefined ? ` stroke-opacity="${style.opacity}"` : ''}/>`;
      }
      return;
    }

    const dx = wpt.x - interaction.current.wx; const dy = wpt.y - interaction.current.wy;

    if (interaction.current.type === 'dragItems') {
      if (!interaction.current.moved && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) interaction.current.moved = true;
      // Smart Guides: nudge the whole selection so its edges/centres align with nearby objects. The
      // guide lines are computed from the snapped result and shown only while the drag is in progress.
      const nextBoard = cloneDeep(b);
      const ids = [...interaction.current.starts.keys()];
      const moving = ids.length ? nextBoard.items.find((i) => i.id === ids[0]) : null;
      let snapX = 0; let snapY = 0;
      if (moving) {
        const first = interaction.current.starts.get(moving.id);
        const others = nextBoard.items.filter((i) => !ids.includes(i.id));
        const g = computeSmartGuides({ x: Math.round(first.x + dx), y: Math.round(first.y + dy), width: moving.width, height: moving.height }, others);
        snapX = g.x - Math.round(first.x + dx);
        snapY = g.y - Math.round(first.y + dy);
        setGuides(g.guides);
      }
      interaction.current.starts.forEach((pos, id) => { const item = nextBoard.items.find((i) => i.id === id); if (item) { item.x = Math.round(pos.x + dx + snapX); item.y = Math.round(pos.y + dy + snapY); } });
      setBoard(nextBoard);
    } else if (interaction.current.type === 'dragGroup') {
      const nextBoard = cloneDeep(b);
      if (!interaction.current.moved && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) interaction.current.moved = true;
      const grp = nextBoard.groups.find((g) => g.id === interaction.current.id);
      let snapX = 0; let snapY = 0;
      if (grp) {
        const others = nextBoard.groups.filter((x) => x.id !== grp.id);
        const g = computeSmartGuides({ x: Math.round(interaction.current.gStart.x + dx), y: Math.round(interaction.current.gStart.y + dy), width: grp.width, height: grp.height }, others);
        snapX = g.x - Math.round(interaction.current.gStart.x + dx);
        snapY = g.y - Math.round(interaction.current.gStart.y + dy);
        setGuides(g.guides);
      }
      if (grp) { grp.x = Math.round(interaction.current.gStart.x + dx + snapX); grp.y = Math.round(interaction.current.gStart.y + dy + snapY); }
      interaction.current.childStarts.forEach((pos, id) => { const item = nextBoard.items.find((i) => i.id === id); if (item) { item.x = Math.round(pos.x + dx + snapX); item.y = Math.round(pos.y + dy + snapY); } });
      setBoard(nextBoard);
    } else if (interaction.current.type === 'resize') {
      interaction.current.delta = { x: dx, y: dy };
      resizeObject(dx, dy, e.shiftKey);
    } else if (interaction.current.type === 'marquee' || interaction.current.type === 'draw-group') {
      const box = document.getElementById('marqueeBox');
      if (box) { box.style.left = `${Math.min(interaction.current.sx, e.clientX) - r.left}px`; box.style.top = `${Math.min(interaction.current.sy, e.clientY) - r.top}px`; box.style.width = `${Math.abs(e.clientX - interaction.current.sx)}px`; box.style.height = `${Math.abs(e.clientY - interaction.current.sy)}px`; }
      if (interaction.current.type === 'draw-group') {
        interaction.current.ex = wpt.x;
        interaction.current.ey = wpt.y;
      } else {
        const x1 = Math.min(interaction.current.wx, wpt.x), y1 = Math.min(interaction.current.wy, wpt.y);
        const x2 = Math.max(interaction.current.wx, wpt.x), y2 = Math.max(interaction.current.wy, wpt.y);
        const hitIds = b.items.filter((i) => i.x < x2 && (i.x + i.width) > x1 && i.y < y2 && (i.y + i.height) > y1).map((i) => i.id);
        // A plain marquee always replaces the previous selection; Shift is the only additive gesture.
        setMarqueeSelection(hitIds, Boolean(e.shiftKey));
      }
    } else if (interaction.current.type === 'erase') {
      const { prevX = wpt.x, prevY = wpt.y } = interaction.current;
      interaction.current.prevX = wpt.x;
      interaction.current.prevY = wpt.y;
      const source = cloneDeep(boardStateRef.current);
      const { changed, items: nextItems } = eraseStrokesAtPoint(source?.items || [], wpt.x, wpt.y, {
        radius: 12 / scale,
        wholeObject: Boolean(e.shiftKey),
        prevX,
        prevY,
      });
      if (changed) setBoard(touchBoard({ ...source, items: nextItems }));
    }
  }, [board, panX, panY, scale, applyTransform, setMarqueeSelection, setGuides, resizeObject, setBoard]);

  const onWindowPointerCancel = useCallback((e) => {
    const active = interaction.current;
    if (!active) return;
    // Ignore cancellation from a different simultaneous pointer when the browser supplies ids.
    if (active.pointerId !== e.pointerId) return;

    if (active.recognitionTimer) clearTimeout(active.recognitionTimer);
    interaction.current = null;
    pendingHistoryRef.current = null;
    pendingMutationRef.current = null;
    lastPressRef.current = null;
    setSpaceDragging(false);
    setIsPanning(false);
    setGuides([]);

    const marquee = document.getElementById('marqueeBox');
    if (marquee) marquee.classList.add('hidden');
    const drawLayer = document.getElementById('liveDrawLayer');
    if (drawLayer) drawLayer.innerHTML = '';

    // Drag, resize, and erase render provisional board state before pointerup. Cancellation is not a
    // commit: restore the last persisted content, the pre-gesture selection, and never touch history.
    if (active.type === 'pan') {
      // Pan movement is persisted incrementally, so cancellation must restore the exact
      // pointer-down transform as well as the in-memory viewport.
      applyTransform(active.px, active.py, active.scale);
    } else if (['dragItems', 'dragGroup', 'resize', 'erase'].includes(active.type) && lastSavedBoardRef.current) {
      setBoard(cloneDeep(lastSavedBoardRef.current));
    }
    if (active.selectionBefore) setSelectedIds(new Set(active.selectionBefore));
  }, [setGuides, setBoard, applyTransform]);

  const onWindowPointerUp = useCallback((e) => {
    const active = interaction.current;
    if (!active || active.pointerId !== e.pointerId) return;
    setSpaceDragging(false);
    setIsPanning(false);
    // Guides are strictly a drag-time affordance: they disappear the moment the drag ends.
    setGuides([]);
    // The pointerdown/mousedown dedupe marker only lives for the duration of one physical press.
    // Clearing it on release means a later press on the same object is never swallowed as a duplicate.
    lastPressRef.current = null;
    if (!interaction.current) return;
    const b = board; if (!b) return;
    // A drag/resize only becomes an undo step if the pointer actually changed the geometry.
    const commitPendingHistory = () => {
      const snap = pendingHistoryRef.current;
      pendingHistoryRef.current = null;
      if (!snap) return;
      if (snapshotBoard(boardStateRef.current) === snap) return; // click without movement
      pushHistorySnapshot(snap);
    };
    if (interaction.current.type === 'marquee') {
      pendingHistoryRef.current = null;
      const box = document.getElementById('marqueeBox'); if (box) box.classList.add('hidden');
    } else if (interaction.current.type === 'erase') {
      const next = touchBoard(boardStateRef.current);
      if (saveCurrentBoard(next)) {
        commitPendingHistory();
        setBoard(next);
      } else {
        setBoard(lastSavedBoardRef.current ? cloneDeep(lastSavedBoardRef.current) : board);
        if (interaction.current.selectionBefore) setSelectedIds(new Set(interaction.current.selectionBefore));
        pendingHistoryRef.current = null;
        setSaveError('บันทึกไม่สำเร็จ การเปลี่ยนแปลงยังไม่ถูกบันทึก');
      }
    } else if (interaction.current.type === 'draw-group') {
      pendingHistoryRef.current = null;
      const box = document.getElementById('marqueeBox'); if (box) box.classList.add('hidden');
      const { wx, wy, ex, ey } = interaction.current;
      const gx = Math.min(wx, ex);
      const gy = Math.min(wy, ey);
      const gw = Math.max(120, Math.abs(ex - wx));
      const gh = Math.max(80, Math.abs(ey - wy));
      const grp = newGroup({ x: Math.round(gx), y: Math.round(gy), width: Math.round(gw), height: Math.round(gh) });
      recordHistory();
      if (commitBoard({ ...boardStateRef.current, groups: [...(boardStateRef.current.groups || []), grp] })) {
        selectOnly(grp.id);
        activateTool('select');
      }
    } else if (interaction.current.type === 'draw') {
      pendingHistoryRef.current = null;
      const layer = document.getElementById('liveDrawLayer'); if (layer) layer.innerHTML = '';
      const draw = interaction.current;
      if (draw.recognitionTimer) clearTimeout(draw.recognitionTimer);
      const pts = draw.recognized ? draw.recognized.points : draw.points;
      const pen = draw.pen;
      // A tap (one point) or a hairline is not a stroke: committing it would leave invisible objects.
      // Bounds come from the raw samples so the item box always encloses the smoothed path.
      const minX = Math.min(...pts.map((p) => p[0])); const minY = Math.min(...pts.map((p) => p[1]));
      const maxX = Math.max(...pts.map((p) => p[0])); const maxY = Math.max(...pts.map((p) => p[1]));
      const tooSmall = Math.max(maxX - minX, maxY - minY) < 3;
      if (pts.length > 1 && !tooSmall) {
        recordHistory();
        // Width captured at pointerdown (pen.width) is the *nominal* setting; the width actually
        // painted also depends on the tip (a marker lays down a broader band). Resolve it once here and
        // store it on the item, so the stroke can never be restyled by a later settings change.
        const strokeWidth = penRenderWidth(pen.style, pen.width);
        const pad = Math.ceil(strokeWidth / 2) + 2;
        const smoothPts = draw.recognized ? pts : smoothPoints(pts, SMOOTHING_DEFAULT);
        const recognizedPath = draw.recognized ? draw.recognized.path.replace(/(-?[\d.]+)\s+(-?[\d.]+)/g, (_, x, y) => `${Number(x) - minX + pad} ${Number(y) - minY + pad}`) : null;
        const drawing = newItem('drawing', {
          x: minX - pad, y: minY - pad,
          width: Math.max(MIN_DRAWING_SIZE, (maxX - minX) + pad * 2),
          height: Math.max(MIN_DRAWING_SIZE, (maxY - minY) + pad * 2),
          // Shift the path by the same padding so it stays centred inside the item box.
          path: recognizedPath || toStrokePath(smoothPts, -minX + pad, -minY + pad),
          points: smoothPts,
          ...(draw.recognized ? { recognizedShape: draw.recognized.kind } : {}),
          strokeColor: pen.color,
          strokeWidth,
          strokeStyle: pen.style,
          zIndex: ++zCounterRef.current,
        });
        const next = touchBoard({ ...boardStateRef.current, items: [...boardStateRef.current.items, drawing] });
        if (saveCurrentBoard(next)) {
          setBoard(next);
        } else {
          setBoard(lastSavedBoardRef.current ? cloneDeep(lastSavedBoardRef.current) : board);
          setSaveError('บันทึกไม่สำเร็จ การวาดนี้ยังไม่ถูกบันทึก');
        }
      }
      // The tool stays armed: the user can keep drawing strokes until they explicitly leave the pencil.
    } else {
      // drag / resize end: board was mutated in place during the move; persist it now
      const next = touchBoard(board);
      if (saveCurrentBoard(next)) {
        commitPendingHistory();
        setBoard(next);
      } else {
        setBoard(lastSavedBoardRef.current ? cloneDeep(lastSavedBoardRef.current) : board);
        if (interaction.current.selectionBefore) setSelectedIds(new Set(interaction.current.selectionBefore));
        pendingHistoryRef.current = null;
        setSaveError('บันทึกไม่สำเร็จ การเปลี่ยนแปลงยังไม่ถูกบันทึก');
      }
    }
    interaction.current = null;
  }, [board, recordHistory, saveCurrentBoard, snapshotBoard, pushHistorySnapshot, setGuides, activateTool, commitBoard, selectOnly, setBoard]);

  const onViewportWheel = useCallback((e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomBy(e.deltaY < 0 ? 0.08 : -0.08);
    else applyTransform(panX - e.deltaX, panY - e.deltaY, scale);
  }, [panX, panY, scale, applyTransform, zoomBy]);

  const onViewportDblClick = useCallback((e) => {
    const vp = boardRef.current;
    if (!vp) return;
    if (e.target !== vp && e.target.id !== 'wbItemsLayer' && e.target.id !== 'wbGroupsLayer' && e.target.id !== 'liveDrawLayer') return;
    const r = vp.getBoundingClientRect();
    const pt = screenToWorld(panX, panY, scale, r, e.clientX, e.clientY);
    addStickyNoteAt(pt.x - 100, pt.y - 85, activeNoteColor, false);
  }, [panX, panY, scale, addStickyNoteAt, activeNoteColor]);

  // ── Text editing history ────────────────────────────────────────────────────
  // A text edit is ONE undo step for the whole editing session, not one per keystroke: the snapshot is
  // taken when the editor opens and pushed when it closes, only if the text actually changed. Without
  // this, editing a shape/sticky/text label could not be undone at all.

  const beginTextEdit = useCallback((id) => {
    if (textEditRef.current && textEditRef.current.itemId === id) return;
    textEditRef.current = { itemId: id, snapshot: snapshotBoard(boardStateRef.current) };
  }, [snapshotBoard]);

  const endTextEdit = useCallback(() => {
    const pending = textEditRef.current;
    textEditRef.current = null;
    if (!pending || !pending.snapshot) return;
    const current = boardStateRef.current;
    if (!current) return;
    // Compare against the live board: a click that opened and closed the editor changes nothing.
    if (pending.snapshot === snapshotBoard(current)) return;
    pushHistorySnapshot(pending.snapshot);
  }, [pushHistorySnapshot, snapshotBoard]);

  // ── Keyboard shortcuts ──────────────────────────────────────────────────────
  // Space is a temporary pan tool, but only while the user is NOT typing. Holding it prevents the
  // browser from scrolling the page; releasing restores the previously selected tool.
  const onKeyDown = useCallback((e) => {
    const canEdit = canEditBoard(boardStateRef.current, actorId);
    // A text edit is one undo step for the whole session; it ends as soon as focus leaves the editor.
    if (textEditRef.current) {
      const activeEl = document.activeElement;
      const stillEditing = activeEl && activeEl.getAttribute && activeEl.getAttribute('data-editor') === textEditRef.current.itemId;
      if (!stillEditing) endTextEdit();
    }
    const active = document.activeElement;
    const activeTag = (active && active.tagName) || '';
    const editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag) || Boolean(active?.isContentEditable);
    // Escape is checked before the typing guard: it closes panels and leaves the pencil even when the
    // focus happens to be inside a text field, which is how the shortcut has always behaved.
    if (e.key === 'Escape' && !editing) {
      setOpenFlyout(null); setNavDropdownOpen(false); setRightDrawerMode(null);
      if (spacePan) setSpacePan(false);
      // Escape leaves the pencil or group placement tool like any other tool change.
      if (interaction.current?.type === 'draw-group') {
        interaction.current = null;
        const box = document.getElementById('marqueeBox'); if (box) box.classList.add('hidden');
      }
      if (currentTool === 'draw' || currentTool === 'group' || currentTool === 'eraser') setCurrentTool('select');
      cancelConnectorMode();
      return;
    }
    // Everything below is a canvas shortcut. While the user is typing (including Ctrl+Z and Space)
    // the field must keep the keystroke, so the canvas stays out of the way entirely.
    if (editing) return;
    // ปุ่มที่โฟกัสด้วยคีย์บอร์ด: Space = กดปุ่ม · ปุ่มที่เพิ่งคลิกด้วยเมาส์ (เช่นเลือกดินสอ): Space = เลื่อนแคนวาสชั่วคราว
    if (e.code === 'Space' && activeTag === 'BUTTON') {
      if (active !== lastPointerButtonRef.current) return;
      active.blur();
    }
    if (e.code === 'Space') {
      e.preventDefault();
      // Temporary pan must not destroy the user's tool choice: keep the flyout mounted so it reappears
      // exactly as it was when Space is released.
      if (!e.repeat) setSpacePan(true);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { if (canEdit) { e.preventDefault(); e.shiftKey ? redo() : undo(); } return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { if (canEdit) { e.preventDefault(); redo(); } return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { if (canEdit) { e.preventDefault(); duplicateSelected(); } return; }
    if (!canEdit && !['v', 'h'].includes(e.key.toLowerCase())) return;
    if (e.key.toLowerCase() === 'v') activateTool('select');
    else if (e.key.toLowerCase() === 'h') activateTool('pan');
    else if (e.key.toLowerCase() === 's') addStickyNote(activeNoteColor, false);
    else if (e.key.toLowerCase() === 'g') activateTool('group');
    else if (e.key.toLowerCase() === 'c') activateTool('comment');
    else if (e.key.toLowerCase() === 't') addTextItem('body');
    else if (e.key.toLowerCase() === 'p') openToolFlyout('draw');
    else if (e.key.toLowerCase() === 'e') activateTool('eraser');
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); }
  }, [activeNoteColor, activateTool, openToolFlyout, addStickyNote, addTextItem, deleteSelected, duplicateSelected, undo, redo, cancelConnectorMode, setRightDrawerMode, currentTool, spacePan, endTextEdit, actorId]);

  const onKeyUp = useCallback((e) => { if (e.code === 'Space') { setSpacePan(false); setSpaceDragging(false); } }, []);

  // จำปุ่มที่กดด้วยเมาส์ล่าสุด (onKeyDown ใช้แยกจากปุ่มที่โฟกัสด้วยคีย์บอร์ด)
  useEffect(() => {
    const remember = (e) => { lastPointerButtonRef.current = e.target?.closest?.('button') || null; };
    window.addEventListener('pointerdown', remember, true);
    return () => window.removeEventListener('pointerdown', remember, true);
  }, []);

  // A window blur while Space is held would otherwise leave the canvas stuck in pan mode.
  useEffect(() => {
    const onBlur = () => { setSpacePan(false); setSpaceDragging(false); setIsPanning(false); };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('keydown', onResizeModifierChange);
    window.addEventListener('keyup', onResizeModifierChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('keydown', onResizeModifierChange);
      window.removeEventListener('keyup', onResizeModifierChange);
    };
  }, [onKeyDown, onKeyUp, onResizeModifierChange]);

  useEffect(() => () => {
    clearTimeout(textSaveTimer.current);
    const active = interaction.current;
    if (active?.type === 'draw') {
      if (active.recognitionTimer) clearTimeout(active.recognitionTimer);
      active.recognitionTimer = null;
      active.recognized = null;
      interaction.current = null;
    }
  }, []);

  useEffect(() => {
    const vp = boardRef.current; if (!vp) return;
    vp.addEventListener('pointerdown', onViewportPointerDown);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    vp.addEventListener('mousedown', onViewportPointerDown);
    window.addEventListener('mousemove', onWindowPointerMove);
    window.addEventListener('mouseup', onWindowPointerUp);
    vp.addEventListener('wheel', onViewportWheel, { passive: false });
    vp.addEventListener('dblclick', onViewportDblClick);
    return () => { vp.removeEventListener('pointerdown', onViewportPointerDown); window.removeEventListener('pointermove', onWindowPointerMove); window.removeEventListener('pointerup', onWindowPointerUp); window.removeEventListener('pointercancel', onWindowPointerCancel); vp.removeEventListener('mousedown', onViewportPointerDown); window.removeEventListener('mousemove', onWindowPointerMove); window.removeEventListener('mouseup', onWindowPointerUp); vp.removeEventListener('wheel', onViewportWheel); vp.removeEventListener('dblclick', onViewportDblClick); };
  }, [onViewportPointerDown, onWindowPointerMove, onWindowPointerUp, onWindowPointerCancel, panX, panY, scale, applyTransform, zoomBy, addStickyNoteAt, activeNoteColor, onViewportWheel, onViewportDblClick]);

  // ── Board lifecycle actions ─────────────────────────────────────────────────
  const renameBoard = useCallback((val) => {
    if (!board || !(boardsOnServer ? canEditBoard(board, actorId) : isOwnedByActor(board, actorId))) return;
    const clean = val.trim() || 'Untitled board';
    setBoardTitleEdit(clean);
    const next = touchBoard({ ...boardStateRef.current, title: clean });
    if (!saveCurrentBoard(next)) return;
    setBoard(next);
  }, [board, saveCurrentBoard, actorId, setBoard]);

  const linkProject = useCallback((projectId) => {
    if (!board || !isOwnedByActor(board, actorId)) return;
    const next = touchBoard({ ...boardStateRef.current, projectId: projectId ? String(projectId) : '' });
    if (!saveCurrentBoard(next)) return;
    setBoard(next);
    setProjectLinkModalOpen(false);
  }, [board, saveCurrentBoard, actorId, setBoard]);

  // เปิด modal โดยตั้งค่าเริ่มต้นเป็นความสัมพันธ์ปัจจุบันเสมอ — ผู้ใช้ต้องกด "บันทึกลิงก์" เอง
  // จึงไม่มีการเขียนทับโปรเจกต์เดิมโดยไม่ตั้งใจ
  const openProjectLinkModal = useCallback(() => {
    setProjectLinkInput(board?.projectId ? String(board.projectId) : '');
    setProjectLinkModalOpen(true);
  }, [board]);

  const updateItemText = useCallback((id, val) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!board) return;
    const item = board.items.find((i) => i.id === id); if (!item) return;
    const nextItems = board.items.map((i) => i.id === id ? { ...i, text: val } : i);
    const next = touchBoard({ ...boardStateRef.current, items: nextItems });
    clearTimeout(textSaveTimer.current);
    setBoard(next);
    // The editor overlays this draft even if a failed persistence rolls board state back.
    const draft = { boardId: next.id, itemId: id, text: val };
    setTextDraft(draft);
    // Remember the pending edit so leaving the board can flush it instead of dropping the keystrokes.
    pendingTextSaveRef.current = draft;
    textSaveTimer.current = setTimeout(() => {
      const pending = pendingTextSaveRef.current;
      const current = boardStateRef.current;
      if (!pending || !current || current.id !== pending.boardId) return;
      const nextBoard = touchBoard({ ...current, items: current.items.map((i) => (i.id === pending.itemId ? { ...i, text: pending.text } : i)) });
      if (commitBoard(nextBoard)) {
        pendingTextSaveRef.current = null;
        setTextDraft((draft) => draft?.boardId === pending.boardId && draft?.itemId === pending.itemId ? null : draft);
      } else setSaveError('บันทึกไม่สำเร็จ กรุณาลองอีกครั้ง ข้อความที่พิมพ์ยังคงอยู่');
    }, 500);
  }, [board, commitBoard, setBoard]);

  const renameGroup = useCallback((id, val) => {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!board) return; const g = board.groups.find((grp) => grp.id === id); if (g) {
      const nextGroups = board.groups.map((grp) => grp.id === id ? { ...grp, title: val.trim() || 'กลุ่มพื้นที่' } : grp);
      const next = touchBoard({ ...boardStateRef.current, groups: nextGroups });
      if (!saveCurrentBoard(next)) return;
      setBoard(next);
    }
  }, [board, saveCurrentBoard, setBoard]);

  const toggleBoardPublic = useCallback((isPublic) => {
    if (!board || !isOwnedByActor(board, actorId)) return;
    const next = touchBoard({ ...boardStateRef.current, visibility: isPublic ? 'public' : 'private' });
    if (!saveCurrentBoard(next)) return;
    setBoard(next);
    setShareModalOpen(false);
  }, [board, saveCurrentBoard, actorId, setBoard]);

  // ── Project integration for Project Workspace ───────────────────────────────

  const selectedCount = selectedIds.size;

  const boardSelectionBarRef = useRef(null);
  const applyPositionBarRef = useRef(null);

  // Recompute the selection bar position from the selected objects' actual rendered
  // bounding box, accounting for canvas pan and zoom. Centers the bar horizontally
  // over the combined selection and places it above the objects with a gap, clamping
  // so it never clips out of the viewport. Falls back below the selection when there
  // is not enough room above. Works for any number of selected objects (incl. groups)
  // and any zoom level / viewport size -- no hardcoded coordinates.
  const applyPositionBar = useCallback(() => {
    const bar = boardSelectionBarRef.current;
    if (!board || selectedCount === 0 || currentTool !== 'select' || !bar) {
      setSelectionBarRect({ left: 0, top: 0, visible: false });
      return;
    }
    const vp = boardRef.current;
    if (!vp) { setSelectionBarRect({ left: 0, top: 0, visible: false }); return; }
    const r = vp.getBoundingClientRect();
    const selected = board.items.filter((i) => selectedIds.has(i.id));
    const selectedGroups = board.groups.filter((g) => selectedIds.has(g.id));
    const all = [...selected, ...selectedGroups];
    if (!all.length) { setSelectionBarRect({ left: 0, top: 0, visible: false }); return; }
    const minX = Math.min(...all.map((o) => o.x));
    const minY = Math.min(...all.map((o) => o.y));
    const maxX = Math.max(...all.map((o) => o.x + o.width));
    const maxY = Math.max(...all.map((o) => o.y + o.height));
    // Canvas/world -> screen space (board-viewport has no transform; pan/scale live on board-world).
    const centerX = r.left + panX + ((minX + maxX) / 2) * scale;
    const topY = r.top + panY + minY * scale;    // top edge of the combined selection bounding box
    const bottomY = r.top + panY + maxY * scale; // bottom edge of the combined selection bounding box
    const br = bar.getBoundingClientRect();
    const GAP = 10;      // spacing between toolbar and selected object(s)
    const PAD = 12;      // minimum distance from viewport edge
    let left = centerX - br.width / 2;
    const minTop = Number.parseFloat(window.getComputedStyle(bar).getPropertyValue('--selection-bar-top')) || PAD;
    let top = topY - br.height - GAP; // above the object(s)
    if (top < minTop) {
      top = bottomY + GAP; // not enough room above -> place below the selection instead
    }
    left = Math.max(PAD, Math.min(window.innerWidth - br.width - PAD, left));
    top = Math.min(Math.max(minTop, top), Math.max(PAD, window.innerHeight - br.height - PAD));
    setSelectionBarRect({ left, top, visible: true });
  }, [board, selectedIds, selectedCount, panX, panY, scale, currentTool]);

  // Keep the ref fresh so the window-resize listener always uses the latest state.
  applyPositionBarRef.current = applyPositionBar;

  // Reposition whenever selection, objects, pan, zoom, or tool changes.
  useLayoutEffect(() => {
    applyPositionBar();
  }, [applyPositionBar]);

  // Re-clamp on viewport resize (selection center does not move on resize, but bounds do).
  useEffect(() => {
    const onResize = () => { if (applyPositionBarRef.current) applyPositionBarRef.current(); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // ── Rendering ───────────────────────────────────────────────────────────────
  // สถานะความสัมพันธ์กับโปรเจกต์ของบอร์ดที่เปิดอยู่ — ใช้ทั้งบนปุ่ม pill และใน modal
  // (linked / unavailable / none) · ชื่อโปรเจกต์จะแสดงเฉพาะเมื่อ resolve ได้จากรายการที่ผู้ใช้มองเห็นเท่านั้น
  const projectLinkState = resolveBoardProject(board?.projectId, projects);
  const unresolvedStoredProjectId = projectLinkState.state === 'unavailable' ? String(board.projectId) : '';
  // Provided so the Exit control (which renders before this line) reads the same resolved link.
  const linkedProjectId = normalizeBoardId(projectLinkState.project?.id);
  const exitLabel = boardExitLabel(exitReason, projectLinkState.project?.name);
  const isSelectionBarVisible = selectedCount > 0 && currentTool === 'select';
  const isEmpty = !board || (board.items.length === 0 && board.groups.length === 0);

  // Invalid / missing board route: show a real "not found" surface instead of an empty canvas.
  // Storage is never touched here — a stale link must not delete or rewrite anything.
  if (!board && notFound) {
    const requestedId = normalizeBoardId(boardId);
    return (
      <section className="board-canvas-shell board-not-found-shell" data-testid="board-not-found">
        <div className="board-not-found-card">
          <div className="board-not-found-icon" aria-hidden="true">
            <LayoutGrid size={28} strokeWidth={2} />
          </div>
          <h1 className="board-not-found-title">{loadError ? 'เปิดบอร์ดไม่สำเร็จ' : 'ไม่พบบอร์ดนี้'}</h1>
          <p className="board-not-found-text">
            {requestedId
              ? (loadError || 'บอร์ดนี้อาจถูกลบไปแล้ว หรือลิงก์ที่เปิดมาไม่ถูกต้อง')
              : 'ลิงก์ที่เปิดมาไม่มีรหัสบอร์ดที่ใช้งานได้'}
          </p>
          {requestedId && <p className="board-not-found-id">รหัสที่ร้องขอ: {requestedId}</p>}
          <div className="board-not-found-actions">
            <button type="button" className="board-not-found-primary" onClick={() => leaveBoard('/boards')} data-testid="board-not-found-back">
              <ChevronLeft size={16} strokeWidth={2.4} /> กลับไปหน้ารวมบอร์ด
            </button>
            <button type="button" className="board-not-found-secondary" onClick={() => leaveBoard('/boards')} data-testid="board-not-found-overview">
              เปิดรายการบอร์ด
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className={`board-canvas-shell${canEditCurrentBoard ? '' : ' board-canvas-readonly'}`} data-testid="board-canvas" data-readonly={!canEditCurrentBoard}>
      {saveError && <p className="board-readonly-notice" role="alert">{saveError}</p>}
      {(board || !boardsOnServer) && !canEditCurrentBoard && <p className="board-readonly-notice" role="status">สิทธิ์ดูเท่านั้น — ไม่สามารถแก้ไขเนื้อหาบอร์ดได้</p>}
      <nav className="board-top-left" aria-label="กระดานข้อมูล">
        <div className="board-pill board-pill-brand">
          <button
            type="button"
            onClick={() => leaveBoard()}
            className="board-exit-btn"
            title={exitLabel}
            aria-label={exitLabel}
            data-testid="board-exit"
          >
            <ChevronLeft size={16} strokeWidth={2.4} />
            <span className="board-exit-label">ออกจากบอร์ด</span>
          </button>
          <div className="board-sep" />
          <button type="button" onClick={() => setNavDropdownOpen((o) => !o)} className="board-brand-btn" aria-label="สลับมุมมองบอร์ด" title="สลับมุมมองบอร์ด">
            <svg viewBox="0 0 24 24" className="board-brand-icon" stroke="#FB7185" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
              <path d="M4 18V6L9.5 13L15 6V18" />
              <path d="M15 6L20 12V18" stroke="#38BDF8" />
            </svg>
          </button>
          <div className="board-title-wrap relative flex items-center">
            <input type="text" readOnly={!canRenameBoard} value={boardTitleEdit} onChange={(e) => setBoardTitleEdit(e.target.value)} onBlur={(e) => renameBoard(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && renameBoard(e.target.value)} className="board-title-input" title="คลิกเพื่อเปลี่ยนชื่อบอร์ด" />
            {boardsOnServer && saveStatus && (
              <span className={`board-save-status${saveStatus === 'error' || saveStatus === 'conflict' ? ' is-error' : ''}`} role="status" data-testid="board-save-status">
                {saveStatus === 'saving' ? 'กำลังบันทึก…' : saveStatus === 'saved' ? 'บันทึกแล้ว' : saveStatus === 'conflict' ? 'มีคนแก้บอร์ดนี้ — รีเฟรชเพื่อโหลดล่าสุด' : 'บันทึกไม่ได้'}
              </span>
            )}
            <button type="button" onClick={() => setNavDropdownOpen((o) => !o)} className="board-menu-btn" title="เมนูบอร์ดและมุมมอง"><ChevronRight size={14} strokeWidth={2.2} /></button>
            {navDropdownOpen && (
              <div className="board-dropdown">
                <div className="board-dropdown-section">MECHA Navigation</div>
                <button type="button" className="board-dropdown-item board-dropdown-item-active" onClick={() => setNavDropdownOpen(false)}><span>Whiteboard Canvas</span><span className="board-badge board-badge-active">ใช้งานอยู่</span></button>
                <button type="button" className="board-dropdown-item" onClick={() => { setNavDropdownOpen(false); leaveBoard('/boards'); }} data-testid="board-dropdown-overview"><span>Boards Overview</span><span className="board-badge">บอร์ดของฉัน / ร่วมกัน / สาธารณะ</span></button>
                {/* เดิมปุ่มนี้กดแล้วไม่มีอะไรเกิดขึ้น — ตอนนี้พาไป Project Workspace ของโปรเจกต์ที่ผูกไว้ (ถ้ามี) */}
                <button type="button" className="board-dropdown-item" onClick={() => { setNavDropdownOpen(false); if (linkedProjectId) leaveBoard('/boards'); }} disabled={!linkedProjectId} data-testid="board-dropdown-project"><span>Project Workspace</span><span className="board-badge">{linkedProjectId ? 'เปิดโปรเจกต์ที่ผูกไว้' : 'ยังไม่ผูกโปรเจกต์'}</span></button>
                <div className="board-dropdown-divider" />
                <button type="button" className="board-dropdown-item board-dropdown-item-create" onClick={() => { setNavDropdownOpen(false); setCreateBoardModalOpen(true); }}>+ สร้างบอร์ดใหม่</button>
                <button type="button" className="board-dropdown-item" onClick={() => { setNavDropdownOpen(false); exportBoardJSON(); }}>ส่งออกบอร์ด (.JSON)</button>
                <div className="board-dropdown-divider" />
                <button type="button" className="board-dropdown-item board-dropdown-item-danger" onClick={() => { setNavDropdownOpen(false); openDeleteModal(); }} disabled={!canDeleteBoard} title={canDeleteBoard ? undefined : 'เฉพาะเจ้าของบอร์ดเท่านั้นที่ลบได้'} data-testid="board-delete-open">ลบบอร์ดนี้…</button>
              </div>
            )}
          </div>
          <div className="board-sep" />
          <button type="button" onClick={undo} disabled={undoStack.length === 0} className="board-icon-btn" title="เลิกทำล่าสุด (Ctrl+Z)" aria-label="เลิกทำล่าสุด (Ctrl+Z)" data-testid="board-undo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg></button>
          <button type="button" onClick={redo} disabled={redoStack.length === 0} className="board-icon-btn" title="ทำซ้ำ (Ctrl+Y)" aria-label="ทำซ้ำ (Ctrl+Y)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/></svg></button>
          <div className="board-sep" />
          <button type="button" onClick={autoArrangeSelectedGrid} className="board-icon-btn board-icon-btn-amber" title="เรียงกริดอัตโนมัติ"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg></button>
          <div className="board-sep" />
          <button type="button" onClick={openProjectLinkModal} disabled={!canManageCurrentBoard} className="board-project-pill" title="เชื่อมโยงโปรเจกต์ MECHA" data-testid="board-project-pill" data-project-state={projectLinkState.state}>
            {projectLinkState.state === 'linked'
              ? projectLinkState.project.name
              : projectLinkState.state === 'unavailable' ? 'โปรเจกต์ไม่พร้อมใช้งาน' : 'Link Project'}
          </button>
        </div>
      </nav>

      <nav className="board-top-right" aria-label="เครื่องมือมุมขวาบน">
        <div className="board-pill board-pill-right">
          <button type="button" onClick={() => setRightDrawerMode('outline')} className="board-icon-btn" title="ภาพรวมรายการบนบอร์ด" aria-label="ภาพรวมรายการบนบอร์ด"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg></button>
          <button type="button" onClick={() => { setRightDrawerMode('comments'); }} className="board-icon-btn board-comment-btn relative" title="ความคิดเห็นบนบอร์ด" aria-label="ความคิดเห็นบนบอร์ด"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span className={`board-comment-badge ${board?.comments.length ? '' : 'hidden'}`}>{board?.comments.length}</span></button>
          <button type="button" onClick={() => leaveBoard('/boards')} className="board-icon-btn" title="Boards Overview" aria-label="ไปที่รายการบอร์ด"><LayoutGrid size={16} /></button>
          <div className="board-sep" />
          {canManageCurrentBoard && <button type="button" onClick={() => setShareModalOpen(true)} className="board-share-btn" title="แชร์บอร์ด">Share</button>}
          {canManageCurrentBoard && <button type="button" onClick={() => setShareModalOpen(true)} className="board-user-badge" title="ผู้ร่วมงานและสิทธิ์">ME</button>}
          <div className="board-sep" />
          <button type="button" onClick={openDeleteModal} disabled={!canDeleteBoard} className="board-icon-btn board-icon-btn-danger" title={canDeleteBoard ? 'ลบบอร์ดนี้' : 'เฉพาะเจ้าของบอร์ดเท่านั้นที่ลบได้'} aria-label="ลบบอร์ดนี้" data-testid="board-delete-btn"><Trash2 size={16} strokeWidth={2} /></button>
        </div>
      </nav>

      <aside className="board-left-dock" aria-label="แถบเครื่องมือด้านซ้าย">
        <div className="board-dock-group">
          <button type="button" onClick={() => activateTool('select')} className={`board-dock-btn ${currentTool === 'select' && !openFlyout ? 'board-dock-btn-active' : ''}`} title="เลือกและย้าย (V)" aria-label="เลือกและย้าย (V)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11V6a1.6 1.6 0 0 1 3.2 0v4h.8V4.6a1.6 1.6 0 0 1 3.2 0V10h.8V6.6a1.6 1.6 0 0 1 3.2 0V15a6 6 0 0 1-6 6h-1.7a5 5 0 0 1-4-2L4.6 14.9a1.6 1.6 0 0 1 2.5-2L9 14.5V11z" /></svg></button>
          <button type="button" onClick={() => activateTool('pan')} className={`board-dock-btn ${currentTool === 'pan' ? 'board-dock-btn-active' : ''}`} title="มือ / ลากแคนวาส (H หรือกดค้าง Space)" aria-label="มือ / ลากแคนวาส (H หรือกดค้าง Space)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"/><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg></button>
        </div>
        <div className="board-dock-group">
          <button type="button" onClick={() => openToolFlyout('sticky')} className={`board-dock-btn ${openFlyout === 'sticky' ? 'board-dock-btn-active' : ''}`} title="โพสต์อิท (S)" aria-label="โพสต์อิท (S)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/></svg></button>
          <button type="button" onClick={() => activateTool('group')} className={`board-dock-btn ${currentTool === 'group' ? 'board-dock-btn-active' : ''}`} title="สร้างกรอบกลุ่ม (G)" aria-label="สร้างกรอบกลุ่ม (G)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="3" strokeDasharray="4 2"/><path d="M3 9h18"/></svg></button>
          <button type="button" onClick={() => activateTool('comment')} className={`board-dock-btn ${currentTool === 'comment' ? 'board-dock-btn-active' : ''}`} title="ปักหมุดความคิดเห็น (C)" aria-label="ปักหมุดความคิดเห็น (C)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></button>
          <button type="button" onClick={() => openToolFlyout('text')} className={`board-dock-btn ${openFlyout === 'text' ? 'board-dock-btn-active' : ''}`} title="ข้อความอิสระ (T)" aria-label="ข้อความอิสระ (T)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/></svg></button>
          <button type="button" onClick={() => openToolFlyout('shapes')} className={`board-dock-btn ${openFlyout === 'shapes' ? 'board-dock-btn-active' : ''}`} title="รูปทรงและลูกศรเชื่อม"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="8" cy="8" r="4"/><rect x="13" y="13" width="7" height="7" rx="1"/><path d="M11 11l3 3"/></svg></button>
          <button type="button" onClick={() => openToolFlyout('stickers')} className={`board-dock-btn ${openFlyout === 'stickers' ? 'board-dock-btn-active' : ''}`} title="สติกเกอร์และแถบสถานะ"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></button>
          {canEditCurrentBoard && <button type="button" onClick={triggerImageUpload} className={`board-dock-btn ${openFlyout === 'image' ? 'board-dock-btn-active' : ''}`} title="อัปโหลดรูปภาพจากคอมพิวเตอร์"><input type="file" id="boardImageFileInput" accept="image/*" className="hidden" onChange={handleImageFileSelected} /><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg></button>}
          <button type="button" onClick={() => openToolFlyout('draw')} className={`board-dock-btn ${currentTool === 'draw' || openFlyout === 'draw' ? 'board-dock-btn-active' : ''}`} title="วาดมืออิสระ (P)" aria-label="วาดมืออิสระ (P)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg></button>
          <button type="button" onClick={() => activateTool('eraser')} className={`board-dock-btn ${currentTool === 'eraser' ? 'board-dock-btn-active' : ''}`} title="ยางลบเส้นวาด (E)" aria-label="ยางลบเส้นวาด (E)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg></button>
          <button type="button" onClick={() => openToolFlyout('frameworks')} className={`board-dock-btn ${openFlyout === 'frameworks' ? 'board-dock-btn-active' : ''}`} title="กรอบโครงสร้างว่างเปล่า"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 12h18"/><path d="M12 3v18"/></svg></button>
          <button type="button" onClick={deleteSelected} className={`board-dock-btn board-dock-btn-delete`} title="ลบวัตถุที่เลือก (Del)" aria-label="ลบวัตถุที่เลือก (Del)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg></button>
          {openFlyout && (
            <div
              className="board-tool-flyout"
              onPointerDown={(e) => {
                // The pencil stays armed while its settings are open, so a press that lands on the
                // panel's own background (not a control) is the user drawing "behind" the panel:
                // close it and start the stroke exactly at the pointer.
                if (currentTool === 'draw' && !e.target.closest('button, input, select, textarea, label, a')) {
                  e.preventDefault();
                  setOpenFlyout(null);
                  startDrawStroke(e);
                }
              }}
            >
              <div className={`board-flyout-panel board-flyout-${openFlyout}`} data-flyout={openFlyout}>
                {openFlyout === 'sticky' && (
                  <>
                    <div className="board-flyout-header"><span className="board-flyout-title">โพสต์อิท</span><span className="board-flyout-caption">คลิกสีเพื่อเพิ่ม</span></div>
                    <div className="board-sticky-color-grid">
                      {STICKY_COLOR_ORDER.map((c) => (
                        <button type="button" key={c} onClick={() => addStickyNote(c, false)} className="board-sticky-color-btn" style={{ backgroundColor: STICKY_COLORS[c].bg }} title={STICKY_COLORS[c].label} aria-label={STICKY_COLORS[c].label} />
                      ))}
                      <button type="button" onClick={() => addStickyNote(activeNoteColor, true)} className="board-sticky-wide-btn">โพสต์อิทขนาดกว้าง (320×170)</button>
                    </div>
                  </>
                )}
                {openFlyout === 'text' && (
                  <>
                    <span className="board-flyout-title">เพิ่มข้อความ</span>
                    <button type="button" onClick={() => addTextItem('heading')} className="board-flyout-item"><div className="board-flyout-item-head text-base font-extrabold text-zinc-900">หัวข้อข้อความ</div><div className="board-flyout-item-sub">หัวข้อหรือชื่อหัวข้อใหญ่ในส่วนต่าง ๆ</div></button>
                    <button type="button" onClick={() => addTextItem('body')} className="board-flyout-item"><div className="board-flyout-item-head text-xs font-medium text-zinc-800">ข้อความย่อหน้า</div><div className="board-flyout-item-sub">คำอธิบายอิสระบนแคนวาส</div></button>
                  </>
                )}
                {openFlyout === 'shapes' && (
                  // draw.io-style shape library: dark charcoal panel, collapsible categories and large
                  // recognisable silhouettes. Every tool keeps its original handler and test id; only
                  // the presentation changes. The whole panel scrolls so all 18 shapes + 9 connectors
                  // stay reachable in a short viewport.
                  <div className="board-library">
                    <div className="board-library-heading">
                      <span className="board-flyout-title">Shape Library</span>
                      <span className="board-library-caption">เลือกเพื่อวางบนแคนวาส</span>
                    </div>
                    <div className="board-library-scroll">
                      {SHAPE_LIBRARY_CATEGORIES.map((category) => {
                        const collapsed = collapsedLibraryGroups.has(category.id);
                        return (
                          <section key={category.id} className="board-library-section" data-category={category.id}>
                            <button
                              type="button"
                              className="board-library-section-toggle"
                              onClick={() => toggleLibraryGroup(category.id)}
                              aria-expanded={!collapsed}
                              aria-controls={`board-library-${category.id}`}
                              data-testid={`library-category-${category.id}`}
                            >
                              <svg className={`board-library-chevron${collapsed ? ' collapsed' : ''}`} viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                              <span className="board-library-section-label board-shape-section-label">{category.label}</span>
                              <span className="board-library-count">{category.shapeIds.length}</span>
                            </button>
                            {!collapsed && (
                              <div id={`board-library-${category.id}`} className="board-shape-grid board-library-grid" role="group" aria-label={category.label}>
                                {category.shapeIds.map((id) => (
                                  <button
                                    type="button"
                                    key={id}
                                    onClick={() => addShapeItem(id)}
                                    className="board-shape-btn board-library-shape"
                                    title={shapeLabel(id)}
                                    aria-label={shapeLabel(id)}
                                    data-testid={`shape-${id}`}
                                  >
                                    <span className="board-shape-preview" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet"><path d={shapePath(id)} /></svg></span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </section>
                        );
                      })}
                      <section className="board-library-section" data-category="connectors">
                        <button
                          type="button"
                          className="board-library-section-toggle"
                          onClick={() => toggleLibraryGroup('connectors')}
                          aria-expanded={!collapsedLibraryGroups.has('connectors')}
                          aria-controls="board-library-connectors"
                          data-testid="library-category-connectors"
                        >
                          <svg className={`board-library-chevron${collapsedLibraryGroups.has('connectors') ? ' collapsed' : ''}`} viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                          <span className="board-library-section-label board-shape-section-label">{CONNECTOR_LIBRARY_LABEL}</span>
                          <span className="board-library-count">{CONNECTOR_KIND_ORDER.length}</span>
                        </button>
                        {!collapsedLibraryGroups.has('connectors') && (
                          <div id="board-library-connectors" className="board-connector-grid board-library-grid" role="group" aria-label="Connectors">
                            {CONNECTOR_KIND_ORDER.map((kind) => (
                              <button
                                type="button"
                                key={kind}
                                onClick={() => startConnectorMode(kind)}
                                className="board-connector-btn board-library-connector"
                                title={CONNECTOR_KINDS[kind].label}
                                aria-label={CONNECTOR_KINDS[kind].label}
                                data-testid={`connector-${kind}`}
                              >
                                {/* Place each preview arrowhead on the end of its route. */}
                                <svg viewBox="0 0 40 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d={kind === 'curved' || kind === 'curvedArrow' ? 'M4 16 Q 20 2 36 14' : kind === 'elbow' || kind === 'elbowArrow' ? 'M4 4 H 20 V 16 H 36' : 'M4 10 H 36'} strokeDasharray={CONNECTOR_KINDS[kind].dashed ? (CONNECTOR_KINDS[kind].dotted ? '1 4' : '6 4') : undefined} />
                                  {CONNECTOR_KINDS[kind].endArrow && <polyline points={kind === 'curved' || kind === 'curvedArrow' ? '28 8 36 14 30 18' : kind === 'elbowArrow' ? '30 12 36 16 30 20' : '30 6 36 10 30 14'} />}
                                  {CONNECTOR_KINDS[kind].startArrow && <polyline points={kind === 'curved' || kind === 'curvedArrow' ? '12 10 4 16 10 20' : '10 6 4 10 10 14'} />}
                                </svg>
                                <span className="board-connector-btn-label">{CONNECTOR_KINDS[kind].label}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </section>
                    </div>
                  </div>
                )}
                {openFlyout === 'stickers' && (
                  <>
                    <span className="board-flyout-title">สติกเกอร์ SVG และแถบสถานะ</span>
                    <div className="board-sticker-grid">
                      {['check', 'star', 'bulb', 'alert', 'flag', 'thumb', 'pin', 'bolt'].map((name) => (
                        <button type="button" key={name} onClick={() => addStickerItem(name)} className="board-sticker-btn" title={name} aria-label={name}><svg className="board-sticker-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">{renderStickerSVG(name)}</svg></button>
                      ))}
                    </div>
                  </>
                )}
                {openFlyout === 'draw' && (
                  <>
                    <div className="board-flyout-header">
                      <div>
                        <span className="board-flyout-title">ปากกาวาดอิสระ</span>
                        <span className="board-flyout-caption" data-testid="pen-hint">เลือกสีและขนาด แล้วลากได้หลายเส้นต่อเนื่อง</span>
                      </div>
                    </div>

                    <div className="board-pen-section">
                      <span className="board-pen-label">สีเส้น</span>
                      <div className="board-pen-colors" role="group" aria-label="สีเส้นปากกา">
                        <input
                          type="color"
                          className="board-pen-color-picker"
                          value={normalizePenColor(penColor)}
                          onChange={(e) => setPenColor(normalizePenColor(e.target.value))}
                          title="เลือกสีอิสระ"
                          aria-label="เลือกสีอิสระ"
                          data-testid="pen-color-picker"
                        />
                        <span className="board-pen-color-value" data-testid="pen-color-value">{normalizePenColor(penColor).toUpperCase()}</span>
                      </div>
                    </div>

                    <div className="board-pen-section">
                      <span className="board-pen-label">หัวปากกา</span>
                      <div className="board-pen-styles" role="group" aria-label="หัวปากกา">
                        {PEN_STYLE_ORDER.map((styleId) => (
                          <button
                            type="button"
                            key={styleId}
                            onClick={() => setPenStyle(styleId)}
                            className={`board-pen-style ${styleId === penStyle ? 'board-pen-style-active' : ''}`}
                            title={PEN_STYLES[styleId].label}
                            aria-pressed={styleId === penStyle}
                            data-testid={`pen-style-${styleId}`}
                          >
                            {/* ตัวอย่างเส้นจริงของหัวปากกานี้ (ใช้ความหนากลางเป็นตัวอย่าง) */}
                            <svg viewBox="0 0 40 10" className="board-pen-style-preview" aria-hidden="true">
                              <line
                                x1="2" y1="5" x2="38" y2="5"
                                stroke="currentColor"
                                strokeWidth={penRenderWidth(styleId, 2.5)}
                                strokeLinecap={PEN_STYLES[styleId].linecap}
                                strokeDasharray={penDashArray(styleId, penRenderWidth(styleId, 2.5)) || undefined}
                                strokeOpacity={PEN_STYLES[styleId].opacity ?? undefined}
                              />
                            </svg>
                            <span>{PEN_STYLES[styleId].label}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="board-pen-section">
                      <span className="board-pen-label">ความหนา (px)</span>
                      <div className="board-pen-width-row">
                        <button
                          type="button"
                          className="board-pen-step"
                          onClick={() => setPenWidth(clampPenWidth(penWidth - PEN_WIDTH_STEP))}
                          title="ลดความหนา"
                          aria-label="ลดความหนา"
                          data-testid="pen-width-down"
                        >
                          <svg viewBox="0 0 24 24" className="board-pen-step-icon" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /></svg>
                        </button>
                        <input
                          type="number"
                          className="board-pen-width-input"
                          min={MIN_PEN_WIDTH}
                          max={MAX_PEN_WIDTH}
                          step={PEN_WIDTH_STEP}
                          value={penWidth}
                          onChange={(e) => setPenWidth(clampPenWidth(e.target.value))}
                          title="ความหนาเส้น (px)"
                          aria-label="ความหนาเส้น"
                          data-testid="pen-width-input"
                        />
                        <button
                          type="button"
                          className="board-pen-step"
                          onClick={() => setPenWidth(clampPenWidth(penWidth + PEN_WIDTH_STEP))}
                          title="เพิ่มความหนา"
                          aria-label="เพิ่มความหนา"
                          data-testid="pen-width-up"
                        >
                          <svg viewBox="0 0 24 24" className="board-pen-step-icon" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /><line x1="12" y1="5" x2="12" y2="19" /></svg>
                        </button>
                      </div>
                      <span className="board-pen-width-range">{MIN_PEN_WIDTH}–{MAX_PEN_WIDTH}px</span>
                    </div>

                    <div className="board-pen-preview">
                      <svg viewBox="0 0 200 24" className="board-pen-preview-svg" aria-hidden="true">
                        <line
                          x1="8" y1="12" x2="192" y2="12"
                          stroke={normalizePenColor(penColor)}
                          strokeWidth={penRenderWidth(penStyle, penWidth)}
                          strokeLinecap={resolvePenStyle(penStyle).linecap}
                          strokeLinejoin={resolvePenStyle(penStyle).linejoin}
                          strokeDasharray={penDashArray(penStyle, penRenderWidth(penStyle, penWidth)) || undefined}
                          strokeOpacity={resolvePenStyle(penStyle).opacity ?? undefined}
                        />
                      </svg>
                      <span className="board-pen-preview-caption" data-testid="pen-width-preview">
                        ตัวอย่างเส้นที่จะวาดถัดไป · {penRenderWidth(penStyle, penWidth)}px
                      </span>
                    </div>
                  </>
                )}
                {openFlyout === 'frameworks' && (
                  <>
                    <span className="board-flyout-title">กริดโครงสร้างว่างเปล่า</span>
                    <button type="button" onClick={() => insertEmptyFramework('2x2')} className="board-flyout-item"><div className="board-flyout-item-head text-xs font-bold text-zinc-900">2×2 แมทริกซ์ quadrant</div><div className="board-flyout-item-sub">พื้นที่กลุ่มว่าง 4 แห่งพร้อมหัวเรื่อง</div></button>
                    <button type="button" onClick={() => insertEmptyFramework('strip')} className="board-flyout-item"><div className="board-flyout-item-head text-xs font-bold text-zinc-900">แนวราบ 3 เฟส</div><div className="board-flyout-item-sub">กรอบกลุ่มว่าง 3 อันวางเรียงด้านข้างกัน</div></button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>

      {isSelectionBarVisible && (
        <div
          ref={boardSelectionBarRef}
          className="board-selection-bar"
          aria-label="แถบเครื่องมือเมื่อเลือกวัตถุ"
          // Sits above the canvas visually but must not eat canvas clicks: with pointer events enabled
          // the floating bar swallowed every click on an object beneath it, which made clicking the
          // heading above a selected text box do nothing. The bar's own buttons re-enable pointer events.
          style={{ left: selectionBarRect.left, top: selectionBarRect.top, transform: 'none', visibility: selectionBarRect.visible ? 'visible' : 'hidden', pointerEvents: 'none' }}
        >
          <span className="board-selection-count" data-testid="board-selection-count">{selectedCount} รายการที่เลือก</span>
          <div className="board-sep-v" />
          <div className="board-selection-colors" style={{ pointerEvents: 'auto' }}>{STICKY_COLOR_ORDER.map((c) => (<button type="button" key={c} onClick={() => recolorSelected(c)} className="board-selection-color" style={{ backgroundColor: STICKY_COLORS[c].bg, borderColor: STICKY_COLORS[c].border }} title={STICKY_COLORS[c].label} aria-label={STICKY_COLORS[c].label} />))}</div>
          <div className="board-sep-v" />
          <button type="button" style={{ pointerEvents: 'auto' }} onClick={duplicateSelected} className="board-selection-action" title="สำเนา (Ctrl+D)">สำเนา</button>
          <button type="button" style={{ pointerEvents: 'auto' }} onClick={bringSelectedToFront} className="board-selection-action" title="นำมาด้านหน้า">ด้านหน้า</button>
          <button type="button" style={{ pointerEvents: 'auto' }} onClick={createGroupFrame} className="board-selection-action board-selection-action-group" title="ห่อในกรอบกลุ่ม">กลุ่ม</button>
          <button type="button" style={{ pointerEvents: 'auto' }} onClick={deleteSelected} className="board-selection-action board-selection-action-delete" title="ลบ"><Trash2 size={14} strokeWidth={2.2} /></button>
        </div>
      )}

      {/* The pencil stays armed until another tool is chosen (like selecting a Photoshop tool), so no
          "currently drawing" banner or "finish drawing" button is shown. */}
      {currentTool === 'connect' && (
        <div className="board-connector-banner" data-testid="board-connector-banner">
          <span>{quickConnect
            ? `คลิกวัตถุปลายทางเพื่อเชื่อมจาก${quickConnect.direction === 'up' ? 'ด้านบน' : quickConnect.direction === 'down' ? 'ด้านล่าง' : quickConnect.direction === 'left' ? 'ด้านซ้าย' : 'ด้านขวา'}`
            : connectorFromId ? 'คลิกวัตถุเป้าหมายเพื่อเชื่อมลูกศร' : 'คลิกวัตถุต้นทางบนแคนวาส'}</span>
          <button type="button" onClick={cancelConnectorMode} className="board-connector-cancel">ยกเลิก</button>
        </div>
      )}

      {/* Spacebar is a temporary hand tool: while held, the viewport pans and the previous tool
          returns on release (see onKeyDown/onKeyUp). */}
      <div
        className={`board-viewport board-viewport-tool-${currentTool}${isPanning ? ' is-panning' : ''}${spacePan ? ' board-viewport-space-pan' : ''}${spacePan && spaceDragging ? ' is-grabbing' : ''}`}
        ref={boardRef}
        tabIndex={0}
        style={{ touchAction: 'none', userSelect: 'none' }}
        onBlur={(e) => {
          if (spacePan && !e.currentTarget.contains(e.relatedTarget)) {
            setSpacePan(false);
            setSpaceDragging(false);
          }
        }}
        onPointerMove={(e) => {
          if (currentTool !== 'eraser') return;
          const r = boardRef.current?.getBoundingClientRect();
          if (r) setEraserCursor({ x: e.clientX - r.left, y: e.clientY - r.top });
        }}
        onPointerLeave={() => { if (eraserCursor) setEraserCursor(null); }}
      >
        {currentTool === 'eraser' && eraserCursor && (
          <div
            className="board-eraser-cursor"
            style={{ left: eraserCursor.x, top: eraserCursor.y }}
            data-testid="board-eraser-cursor"
            aria-hidden="true"
          />
        )}
        <div className="board-world" style={{ transform: `translate(${panX}px, ${panY}px) scale(${scale})` }}>
          <svg id="connectorsLayer" className="board-svg-layer" width="1" height="1">
            <defs>
              {/* Diamond markers put the tip on the vertex; other endpoints keep their existing overlap. */}
              {[false, true].flatMap((active) => (
                [false, true].flatMap((diamond) => {
                  const suffix = `${diamond ? '-diamond' : ''}${active ? '-active' : ''}`;
                  const fill = active ? '#2563EB' : '#3F3F46';
                  return [
                    <marker key={`end${suffix}`} id={`conn-arrow${suffix}`} markerWidth="10" markerHeight="8" refX={diamond ? 10 : 9} refY="4" orient="auto" markerUnits="strokeWidth"><polygon points="0 0, 10 4, 0 8" fill={fill} /></marker>,
                    <marker key={`start${suffix}`} id={`conn-arrow-start${suffix}`} markerWidth="10" markerHeight="8" refX={diamond ? 0 : 1} refY="4" orient="auto" markerUnits="strokeWidth"><polygon points="10 0, 0 4, 10 8" fill={fill} /></marker>,
                  ];
                })
              ))}
            </defs>
            {board && (board.connectors || []).map((conn) => {
              // Attached connectors are recomputed from the current shape boxes on every render, so
              // they stay glued to their shapes through a move or resize.
              const kind = resolveConnectorKind(conn.kind);
              const d = connectorPath(conn, board.items);
              const active = selectedIds.has(conn.id);
              const stroke = active ? '#2563EB' : '#3F3F46';
              const marker = (itemId, direction) => {
                const diamond = board.items.some((item) => item.id === itemId && item.shapeType === 'diamond');
                return `url(#conn-arrow${direction}${diamond ? '-diamond' : ''}${active ? '-active' : ''})`;
              };
              const markerEnd = kind.endArrow ? marker(conn.toId, '') : undefined;
              const markerStart = kind.startArrow ? marker(conn.fromId, '-start') : undefined;
              // Straight-connector guidance: when the two endpoints line up (perfectly horizontal or
              // vertical) the connector is flagged so a subtle "straight" cue can be shown. This never
              // changes the connector's type or route — elbow connectors use their routed path.
              const pts = connectorPoints(conn, board.items);
              const straight = kind.route !== 'elbow' && isStraight({ x: pts.x1, y: pts.y1 }, { x: pts.x2, y: pts.y2 });
              return (
                <g key={conn.id} className={`board-connector${active ? ' selected' : ''}${straight ? ' is-straight' : ''}`} data-conn-id={conn.id} data-conn-kind={conn.kind} data-from={conn.fromId || ''} data-to={conn.toId || ''} data-straight={straight ? 'true' : 'false'}>
                  {/* A wide, transparent hit line sits under the visible stroke: the connector can be
                      clicked without its hit area stealing clicks meant for a shape. */}
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    className="board-connector-hit"
                    onPointerDown={(e) => { e.stopPropagation(); if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return; setSelectedIds(new Set([conn.id])); }}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={active ? 2.6 : 2}
                    strokeDasharray={connectorDash(conn)}
                    strokeLinecap="round"
                    markerEnd={markerEnd}
                    markerStart={markerStart}
                    pointerEvents="none"
                    className="board-connector-line"
                  />
                </g>
              );
            })}
          </svg>
          {/* Smart Guides overlay: temporary alignment/spacing lines shown only while dragging. */}
          <svg id="smartGuidesLayer" className="board-svg-layer board-smart-guides" width="1" height="1" aria-hidden="true">
            {activeGuides.map((g, i) => (g.axis === 'x'
              ? <line key={i} className={`board-guide board-guide-${g.kind || 'edge'}`} x1={g.pos} y1={g.start} x2={g.pos} y2={g.end} />
              : <line key={i} className={`board-guide board-guide-${g.kind || 'edge'}`} x1={g.start} y1={g.pos} x2={g.end} y2={g.pos} />
            ))}
          </svg>
          <div className="board-groups-layer">
            {board && board.groups.map((g) => (
              <div key={g.id} data-obj-id={g.id} onPointerDown={(e) => onGroupPointerDown(e, g.id)} className={`board-canvas-item board-group ${selectedIds.has(g.id) ? 'selected' : ''}`} style={{ transform: `translate(${g.x}px, ${g.y}px)`, width: g.width, height: g.height }}>
                <div className="board-group-header px-2 py-1.5 flex items-center justify-between cursor-move">
                  <input type="text" value={g.title} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => renameGroup(g.id, e.target.value)} className="board-group-title-input" />
                </div>
                <div className="board-resize-handle" onPointerDown={(e) => onResizePointerDown(e, 'group', g.id)} />
              </div>
            ))}
          </div>
          <div className="board-items-layer">
            {board && board.items.map((item) => {
              const selClass = selectedIds.has(item.id) ? 'selected' : '';
              const baseStyle = { transform: `translate(${item.x}px, ${item.y}px)`, width: item.width, height: item.height, zIndex: item.zIndex || 10 };
              if (item.type === 'sticky') {
                return (
                  <div
                    key={item.id}
                    data-obj-id={item.id}
                    onPointerDown={(e) => onItemPointerDown(e, item.id)}
                    onMouseDown={(e) => {
                      // mousedown bubbles up from the sticky textarea (whose
                      // pointerDown is stopped so a text click does not select
                      // the item), so this is what initiates a drag started
                      // from inside the sticky text. The resize handle stops
                      // propagation itself; guard it here too so a mousedown on
                      // the handle never starts a drag that would clobber a
                      // resize that pointerDown already set up.
                      if (e.target.closest && e.target.closest('.board-resize-handle')) return;
                      onItemPointerDown(e, item.id);
                    }}
                    style={{ ...baseStyle }}
                    className={`board-canvas-item board-sticky note-${item.color} ${selClass}`}
                  >
                    <div className="board-sticky-header px-2 pt-1 pb-1 flex items-center justify-between cursor-grab relative z-10"><span className="board-sticky-line" /><button type="button" onClick={(e) => { e.stopPropagation(); deleteSingleItem(item.id); }} className="board-sticky-delete" title="ลบรายการนี้">✕</button></div>
                    <textarea data-editor={item.id} readOnly={!canEditCurrentBoard} onPointerDown={(e) => e.stopPropagation()} onFocus={() => { if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return; selectOnly(item.id); beginTextEdit(item.id); }} onChange={(e) => {
                      if (!canEditBoard(boardStateRef.current, actorIdRef.current)) {
                        e.currentTarget.value = textDraft?.boardId === board.id && textDraft?.itemId === item.id ? textDraft.text : (item.text || '');
                        return;
                      }
                      updateItemText(item.id, e.target.value);
                    }} onBlur={endTextEdit} placeholder="เขียนบันทึก..." className="board-sticky-textarea" value={textDraft?.boardId === board.id && textDraft?.itemId === item.id ? textDraft.text : (item.text || '')} />
                    <div className="board-resize-handle" onPointerDown={(e) => onResizePointerDown(e, 'item', item.id)} />
                  </div>
                );
              }
              if (item.type === 'text') {
                const textCls = item.variant === 'heading' ? 'text-xl font-extrabold text-zinc-900' : 'text-sm font-medium text-zinc-800';
                return (
                  <div key={item.id} data-obj-id={item.id} onPointerDown={(e) => onItemPointerDown(e, item.id)} style={{ ...baseStyle }} className={`board-canvas-item board-text rounded-xl hover:bg-white/60 p-2 ${selClass} ${textCls}`}>
                    <textarea data-editor={item.id} readOnly={!canEditCurrentBoard} onPointerDown={(e) => e.stopPropagation()} onFocus={() => { if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return; selectOnly(item.id); beginTextEdit(item.id); }} onChange={(e) => {
                      if (!canEditBoard(boardStateRef.current, actorIdRef.current)) {
                        e.currentTarget.value = textDraft?.boardId === board.id && textDraft?.itemId === item.id ? textDraft.text : (item.text || '');
                        return;
                      }
                      updateItemText(item.id, e.target.value);
                    }} onBlur={endTextEdit} placeholder={item.variant === 'heading' ? 'หัวข้อ...' : 'พิมพ์ข้อความ...'} className="board-text-textarea" value={textDraft?.boardId === board.id && textDraft?.itemId === item.id ? textDraft.text : (item.text || '')} />
                    <div className="board-resize-handle" onPointerDown={(e) => onResizePointerDown(e, 'item', item.id)} />
                  </div>
                );
              }
              if (item.type === 'shape') {
                // Flowchart silhouettes are real SVG paths inside the item's own box, so every shape
                // has its own outline rather than a differently-labelled rectangle. The label is a
                // centred span; only an explicit double-click swaps it for an input.
                const editing = editingShapeId === item.id;
                const isSelected = selectedIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    data-obj-id={item.id}
                    data-shape-type={item.shapeType || 'rect'}
                    data-editing-shape={editing ? 'true' : undefined}
                    onPointerDown={(e) => onItemPointerDown(e, item.id)}
                    onDoubleClick={(e) => {
                      // Only a shape's own body opens its text editor. The resize handle and the
                      // quick-connect arrows are excluded so neither can open two editors.
                      e.stopPropagation();
                      if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
                      if (e.target.closest && e.target.closest('.board-resize-handle, .board-quick-connect')) return;
                      setSelectedIds(new Set([item.id]));
                      beginTextEdit(item.id);
                      setEditingShapeId(item.id);
                    }}
                    style={{ ...baseStyle }}
                    className={`board-canvas-item board-shape-body ${isSelected ? 'selected' : ''} cursor-move`}
                  >
                    <svg className="board-shape-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                      <path className="board-shape-path" d={shapePath(item.shapeType)} vectorEffect="non-scaling-stroke" />
                    </svg>
                    {editing ? (
                      <input
                        ref={shapeEditRef}
                        type="text"
                        readOnly={!canEditCurrentBoard}
                        autoFocus
                        value={item.text || ''}
                        data-editor={item.id}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          if (!canEditBoard(boardStateRef.current, actorIdRef.current)) { e.currentTarget.value = item.text || ''; return; }
                          updateItemText(item.id, e.target.value);
                        }}
                        onBlur={() => { endTextEdit(); setEditingShapeId(null); }}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          // Enter and Escape both commit; the text is already saved on every keystroke.
                          if (e.key === 'Enter' || e.key === 'Escape') { endTextEdit(); setEditingShapeId(null); }
                        }}
                        placeholder="ป้ายกำกับ"
                        className="board-shape-input"
                      />
                    ) : (
                      <span className="board-shape-label">{item.text || ''}</span>
                    )}
                    <div className="board-resize-handle" onPointerDown={(e) => onResizePointerDown(e, 'item', item.id)} />
                    {isSelected && !editing && renderQuickConnect(item.id)}
                  </div>
                );
              }
              if (item.type === 'sticker') {
                return (
                  <div key={item.id} data-obj-id={item.id} onPointerDown={(e) => onItemPointerDown(e, item.id)} style={{ ...baseStyle }} className={`board-canvas-item board-sticker p-1 cursor-move ${selClass}`}>{renderStickerSVG(item.stickerName)}<div className="board-resize-handle" onPointerDown={(e) => onResizePointerDown(e, 'item', item.id)} /></div>
                );
              }
              if (item.type === 'image') {
                return (
                  <div key={item.id} data-obj-id={item.id} onPointerDown={(e) => onItemPointerDown(e, item.id)} style={{ ...baseStyle }} className={`board-canvas-item board-image rounded-xl overflow-hidden bg-white border border-zinc-200 shadow-md cursor-move ${selClass}`}>
                    <img src={item.src} alt="อัปโหลด" className="board-image-img" />
                    <div className="board-resize-handle" onPointerDown={(e) => onResizePointerDown(e, 'item', item.id)} />
                  </div>
                );
              }
              if (item.type === 'drawing') {
                // Every stroke renders with the values saved on the item itself, so changing the pen
                // settings later never restyles existing drawings.
                const penStyle = resolvePenStyle(item.strokeStyle);
                return (
                  <div key={item.id} data-obj-id={item.id} onPointerDown={(e) => onItemPointerDown(e, item.id)} style={{ ...baseStyle }} className={`board-canvas-item board-drawing cursor-move ${selClass}`} data-stroke-color={item.strokeColor || ''} data-stroke-style={item.strokeStyle || ''} data-stroke-width={item.strokeWidth || ''}>
                    <svg width={item.width} height={item.height} viewBox={`0 0 ${item.width} ${item.height}`} className="board-drawing-svg"><path d={item.path} fill="none" stroke={item.strokeColor} strokeWidth={item.strokeWidth} strokeLinecap={penStyle.linecap} strokeLinejoin={penStyle.linejoin} strokeDasharray={penDashArray(item.strokeStyle, item.strokeWidth) || undefined} strokeOpacity={penStyle.opacity ?? undefined} /></svg>
                  </div>
                );
              }
              if (item.type === 'commentPin') {
                return (
                  <div key={item.id} data-obj-id={item.id} onPointerDown={(e) => onItemPointerDown(e, item.id)} onClick={() => setRightDrawerMode('comments')} style={{ ...baseStyle }} className={`board-canvas-item board-comment-pin w-8 h-8 rounded-full bg-blue-600 text-white shadow-lg flex items-center justify-center cursor-pointer ring-2 ring-white ${selClass}`} title={item.text || 'ตัวชี้ความคิดเห็น'}><svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></div>
                );
              }
              return null;
            })}
          </div>
          <svg id="liveDrawLayer" className="board-svg-layer" width="1" height="1"></svg>
        </div>

        <div className={`board-empty-hint ${isEmpty ? '' : 'hidden'}`} style={{ pointerEvents: 'none' }}>
          <div className="board-empty-card"><p className="board-empty-title">แคนวาสกระดานข้อมูลที่สะอาด</p><p className="board-empty-sub">เลือกเครื่องมือจากแถบด้านซ้าย ดับเบิลคลิกที่ตารางเพื่อวางโพสต์อิท หรือกด <kbd>S</kbd></p></div>
        </div>
        <div id="marqueeBox" className="board-marquee hidden"></div>
      </div>

      <div className="board-bottom-right">
        <div className={`board-minimap-panel ${minimapVisible ? '' : 'hidden'}`}>
          <div className="board-minimap-header"><span className="board-minimap-label">Minimap</span><span className="board-minimap-count">{board ? board.items.length + board.groups.length : 0} รายการ</span></div>
          <div className="board-minimap-body">
            <div className="board-minimap-objects">
              {board && [...board.groups, ...board.items].map((obj) => {
                const bg = obj.color ? STICKY_COLORS[obj.color]?.bg : '#94A3B8';
                return <div key={obj.id} className="board-minimap-object" style={{ left: 90 + obj.x * 0.04, top: 42 + obj.y * 0.04, width: Math.max(4, obj.width * 0.04), height: Math.max(4, obj.height * 0.04), backgroundColor: bg }} />;
              })}
            </div>
            <div className="board-minimap-viewport-rect" />
          </div>
        </div>
        <button type="button" onClick={fitToScreen} className="board-icon-btn board-fit-btn" title="พอดีจอทั้งหมด" aria-label="พอดีจอทั้งหมด">
          <Maximize size={16} strokeWidth={2} />
        </button>
        <div className="board-zoom-pill">
          <button type="button" onClick={() => setMinimapVisible((v) => !v)} className="board-icon-btn" title="สลับมินิแมป" aria-label="สลับมินิแมป">
            <MapOutline size={16} strokeWidth={2} />
          </button>
          <div className="board-sep-v" />
          <button type="button" onClick={() => zoomBy(-0.15)} className="board-icon-btn" title="ย่อ" aria-label="ย่อ">
            <Minus size={14} strokeWidth={2.4} />
          </button>
          <button type="button" onClick={resetZoom} className="board-zoom-label" title="รีเซ็ตซูม 100%">{Math.round(scale * 100)}%</button>
          <button type="button" onClick={() => zoomBy(0.15)} className="board-icon-btn" title="ขยาย" aria-label="ขยาย">
            <Plus size={14} strokeWidth={2.4} />
          </button>
        </div>
      </div>

      <aside className={`board-right-drawer ${rightDrawerMode ? '' : 'hidden'}`}>
        <div className="board-drawer-header"><h3 className="board-drawer-title">{rightDrawerMode === 'outline' ? 'โครงร่างบอร์ด' : 'ความคิดเห็นบอร์ด'}</h3><button type="button" onClick={() => setRightDrawerMode(null)} className="board-drawer-close"><X size={16} strokeWidth={2} /></button></div>
        <div className="board-drawer-body">
          {rightDrawerMode === 'outline' ? (
            <div className="board-outline-body">{isEmpty ? <p className="board-outline-empty">แคนวาสว่างเปล่า เพิ่มบันทึกหรือกรอบเพื่อแสดงในโครงร่าง</p> : renderOutline()}</div>
          ) : (
            <>
              <div className="board-comments-list">{board && board.comments.length === 0 ? <p className="board-outline-empty">ยังไม่มีความคิดเห็น เริ่มการสนทนาได้เลย</p> : renderComments()}</div>
              {canEditCurrentBoard && <form onSubmit={submitBoardComment} className="board-comment-form"><input type="text" id="boardCommentInput" required placeholder="เพิ่มความคิดเห็น..." className="board-comment-input" /><button type="submit" className="board-comment-post">โพสต์</button></form>}
            </>
          )}
        </div>
      </aside>

      {createBoardModalOpen && (
        <div className="board-modal-overlay" onClick={() => setCreateBoardModalOpen(false)}>
          <div className="board-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="board-modal-title">สร้างกระดานข้อมูลใหม่</h3>
            <form onSubmit={handleCreateBoard} className="board-modal-form space-y-3">
              <div><label className="board-modal-label">ชื่อบอร์ด</label><input type="text" required defaultValue="" onChange={(e) => setNewBoardTitle(e.target.value)} placeholder="Untitled mural" className="board-modal-input" /></div>
              <div><label className="board-modal-label">การมองเห็น</label><select value={newBoardVisibility} onChange={(e) => setNewBoardVisibility(e.target.value)} className="board-modal-input"><option value="private">ส่วนตัว (บอร์ดของฉัน)</option><option value="public">บอร์ดสาธารณะ</option></select></div>
              <div>
                <label className="board-modal-label">เชื่อมโยงโปรเจกต์ MECHA (ไม่บังคับ)</label>
                {/* เลือกจากรายการที่ผู้ใช้มองเห็นเท่านั้น — ไม่มีช่องกรอกรหัสอิสระ จึงผูก id ที่ไม่มีจริงไม่ได้ */}
                <select value={newBoardProjectId} onChange={(e) => setNewBoardProjectId(e.target.value)} className="board-modal-input" data-testid="board-create-project">
                  <option value="">ไม่เชื่อมโยง (บอร์ดเดี่ยว)</option>
                  {projects.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
                </select>
              </div>
              <div className="board-modal-actions"><button type="button" onClick={() => setCreateBoardModalOpen(false)} className="board-modal-cancel">ยกเลิก</button><button type="submit" className="board-modal-save">สร้างและเปิด</button></div>
            </form>
          </div>
        </div>
      )}
      {shareModalOpen && canManageCurrentBoard && (
        <div className="board-modal-overlay" onClick={() => setShareModalOpen(false)}>
          <div className="board-modal" onClick={(e) => e.stopPropagation()}>
            <div className="board-modal-header"><h3 className="board-modal-title">แชร์บอร์ด</h3><button type="button" onClick={() => setShareModalOpen(false)} className="board-modal-close">✕</button></div>
            <form onSubmit={handleInviteCollaborator} className="board-share-form"><input type="text" required placeholder="รหัสพนักงานหรืออีเมล..." className="board-share-input" /><select className="board-share-input" aria-label="สิทธิ์ผู้ร่วมงาน"><option value="edit">แก้ไขได้</option><option value="view">ดูได้อย่างเดียว</option></select><button type="submit" className="board-share-invite">เชิญ</button></form>
            <div className="board-share-members">{renderShareMembers()}</div>
            <p className="board-share-local-note">{boardsOnServer ? 'คนที่เชิญเห็นบอร์ดนี้จากบัญชีของตัวเอง · บอร์ดสาธารณะเห็นได้ทุกคนที่เข้าสู่ระบบ' : 'การแชร์และบอร์ดสาธารณะใช้ข้อมูลในเบราว์เซอร์นี้เท่านั้น ไม่ซิงก์ข้ามบัญชี อุปกรณ์ หรือเบราว์เซอร์ และไม่ใช่การเผยแพร่บนอินเทอร์เน็ต'}</p><div className="board-share-public"><label className="board-share-public-label">แสดงในบอร์ดสาธารณะ <input type="checkbox" defaultChecked={board?.visibility === 'public'} onChange={(e) => toggleBoardPublic(e.target.checked)} /> </label></div>
            <div className="board-modal-actions"><button type="button" onClick={() => setShareModalOpen(false)} className="board-modal-cancel">เสร็จสิ้น</button></div>
          </div>
        </div>
      )}
      {projectLinkModalOpen && (
        <div className="board-modal-overlay" onClick={() => setProjectLinkModalOpen(false)}>
          <div className="board-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="board-modal-title">เชื่อมโยงกับโปรเจกต์ MECHA</h3>
            <select
              value={projectLinkInput}
              onChange={(e) => setProjectLinkInput(e.target.value)}
              className="board-modal-input"
              data-testid="board-link-project"
            >
              <option value="">ไม่เชื่อมโยง (บอร์ดเดี่ยว)</option>
              {projects.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
              {unresolvedStoredProjectId && (
                <option value={unresolvedStoredProjectId}>โปรเจกต์ไม่พร้อมใช้งาน #{unresolvedStoredProjectId}</option>
              )}
            </select>
            {unresolvedStoredProjectId && (
              <p className="text-muted small mb-0" role="status" data-testid="board-link-unavailable-note">
                โปรเจกต์เดิมไม่อยู่ในรายการที่คุณเข้าถึงได้ — เลือกโปรเจกต์ใหม่ หรือเลือก “ไม่เชื่อมโยง” เพื่อยกเลิก
              </p>
            )}
            <div className="board-modal-actions"><button type="button" onClick={() => setProjectLinkModalOpen(false)} className="board-modal-cancel">ยกเลิก</button><button type="button" onClick={() => linkProject(projectLinkInput)} className="board-modal-save board-modal-save-link">บันทึกลิงก์</button></div>
          </div>
        </div>
      )}
      {deleteModalOpen && (
        <div className="board-modal-overlay" onClick={() => setDeleteModalOpen(false)}>
          <div className="board-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="board-delete-title" data-testid="board-delete-modal">
            <h3 className="board-modal-title" id="board-delete-title">ลบบอร์ดนี้?</h3>
            <p className="board-delete-text" data-testid="board-delete-text">
              “{board?.title || 'Untitled board'}” {boardsOnServer ? 'จะถูกลบถาวร ทุกคนที่เห็นบอร์ดนี้จะเปิดไม่ได้อีก' : 'จะถูกลบออกจากเบราว์เซอร์เครื่องนี้อย่างถาวร'}
              {linkedProjectId ? ' — ตัวโปรเจกต์และงานในโปรเจกต์จะไม่ถูกลบ' : ''}
            </p>
            <div className="board-modal-actions">
              <button type="button" onClick={() => setDeleteModalOpen(false)} className="board-modal-cancel" data-testid="board-delete-cancel">ยกเลิก</button>
              <button type="button" onClick={confirmDeleteBoard} className="board-modal-save board-modal-danger" data-testid="board-delete-confirm">ลบบอร์ด</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );

  // ── Inline render helpers ───────────────────────────────────────────────────
  function handleImageFileSelected(e) {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return;
    if (!canEditBoard(boardStateRef.current, actorId)) return;
    const file = e.target.files?.[0]; if (!file) return;
    // โหมด api: รูปเก็บเป็น data URL ในบอร์ด (server รับทั้งบอร์ด ≤ 15MB) — จำกัดรูปละ 2MB ให้บอร์ดไม่หนักเกิน
    if (boardsOnServer && file.size > 2 * 1024 * 1024) { setSaveError('รูปใหญ่เกิน 2 MB — ย่อรูปก่อนแล้วลองใหม่'); e.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (!canEditBoard(boardStateRef.current, actorId)) return;
      if (!boardRef.current || !board) return;
      recordHistory();
      const r = boardRef.current.getBoundingClientRect();
      const center = screenToWorld(panX, panY, scale, r, r.left + r.width / 2, r.top + r.height / 2);
      const item = newItem('image', { x: Math.round(center.x - 150), y: Math.round(center.y - 110), width: 300, height: 220, src: ev.target.result, zIndex: ++zCounterRef.current });
      const next = touchBoard({ ...boardStateRef.current, items: [...boardStateRef.current.items, item] });
      if (!saveCurrentBoard(next)) return;
      setBoard(next);
      setSelectedIds(new Set([item.id])); setCurrentTool('select');
    };
    reader.readAsDataURL(file); e.target.value = '';
  }
  function triggerImageUpload() { if (!canEditBoard(boardStateRef.current, actorId)) return; setOpenFlyout(null); const input = document.getElementById('boardImageFileInput'); if (input) input.click(); }

  // The four directional controls around a selected shape (screenshot 1). Clicking one arms Quick
  // Connect: the next shape the user clicks becomes the target and a connector is created between them.
  function renderQuickConnect(itemId) {
    const armed = quickConnect && quickConnect.fromId === itemId ? quickConnect.direction : null;
    return (
      <div className="board-quick-connect" data-quick-connect={itemId}>
        {QUICK_CONNECT_DIRS.map((d) => (
          <button
            key={d.dir}
            type="button"
            className={`board-quick-connect-btn ${d.cls}${armed === d.dir ? ' board-quick-connect-active' : ''}`}
            title={d.label}
            aria-label={d.label}
            data-quick-dir={d.dir}
            onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
            onClick={(e) => { e.stopPropagation(); startQuickConnect(itemId, d.dir, quickConnect?.kind ?? (currentTool === 'connect' ? pendingConnectorKind : 'elbowArrow')); }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: `rotate(${d.dir === 'up' ? 0 : d.dir === 'right' ? 90 : d.dir === 'down' ? 180 : 270}deg)` }}>
              <line x1="12" y1="19" x2="12" y2="5" />
              <polyline points="6 11 12 5 18 11" />
            </svg>
          </button>
        ))}
      </div>
    );
  }

  function renderShareMembers() {
    if (!board) return null;
    return (
      <>
        <div className="board-share-member-row"><span className="board-share-member-me">ME (คุณ)</span><span className="board-share-member-role">เจ้าของ</span></div>
        {board.collaborators.map((c, idx) => (
          <div key={idx} className="board-share-member-row"><span className="board-share-member-user">{c.user || c.userId}</span><div className="board-share-member-role-actions"><span className="board-share-member-role">{c.role === 'edit' ? 'แก้ไขได้' : 'ดูได้อย่างเดียว'}</span><button type="button" onClick={() => removeMember(idx)} className="board-share-remove">✕</button></div></div>
        ))}
      </>
    );
  }
  function removeMember(idx) { if (!board || !isOwnedByActor(board, actorId)) return; const collaborators = [...board.collaborators]; collaborators.splice(idx, 1); const next = touchBoard({ ...boardStateRef.current, collaborators }); if (!saveCurrentBoard(next)) return; setBoard(next); }
  function handleInviteCollaborator(e) { e.preventDefault(); if (!board || !isOwnedByActor(board, actorId)) return; const userField = e.currentTarget.querySelector('input[type="text"]'); const roleField = e.currentTarget.querySelector('select'); if (!userField || !roleField) return; const u = userField.value.trim(); if (!u) return; const role = roleField.value === 'view' ? 'view' : 'edit'; const next = touchBoard({ ...boardStateRef.current, collaborators: [...board.collaborators, boardsOnServer ? { userId: u.toLowerCase(), role } : { user: u, role }] }); if (!saveCurrentBoard(next)) return; setBoard(next); userField.value = ''; }
  async function handleCreateBoard(e) {
    e.preventDefault();
    // ตรวจที่ขอบเขตการบันทึก: เก็บได้เฉพาะ id ที่อยู่ในรายการโปรเจกต์ที่ผู้ใช้มองเห็น (หรือว่าง = บอร์ดเดี่ยว)
    const target = projects.find((p) => String(p.id) === String(newBoardProjectId));
    if (creatingRef.current || !flushTextSave()) return;
    const created = createBlankBoard({ title: newBoardTitle.trim() || 'Untitled board', visibility: newBoardVisibility, projectId: target ? String(target.id) : '', ownerId: actorId || '' });
    creatingRef.current = true;
    const creation = await createBoardAnywhere(created);
    creatingRef.current = false;
    if (!creation.ok) { setSaveError(creation.error ? `สร้างบอร์ดไม่สำเร็จ: ${creation.error}` : 'สร้างบอร์ดไม่สำเร็จ กรุณาลองอีกครั้ง'); return; }
    const originState = openBoardRef.current
      ? { [BOARD_ORIGIN_STATE_KEY]: openBoardRef.current[BOARD_ORIGIN_STATE_KEY] }
      : {};
    // Navigate to the new board's own route instead of swapping the board under the current URL —
    // otherwise the address bar keeps pointing at the previous board while the new one is edited.
    navigate(`/boards/${created.id}`, { state: originState, replace: true });
    setBoards((prev) => creation.boards || [created, ...prev]); setCreateBoardModalOpen(false); setNewBoardProjectId(''); setNewBoardTitle(''); setCurrentTool('select');
  }
  function exportBoardJSON() { if (!board) return; const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(board, null, 2)); const a = document.createElement('a'); a.setAttribute('href', dataStr); a.setAttribute('download', `${board.title.replace(/\s+/g, '_')}.json`); document.body.appendChild(a); a.click(); a.remove(); }
  function renderOutline() { if (!board) return null; const entries = [...board.groups.map((g) => ({ id: g.id, label: g.title, tag: 'กลุ่ม', x: g.x, y: g.y })), ...board.items.map((i) => ({ id: i.id, label: i.text || i.type.toUpperCase(), tag: i.type, x: i.x, y: i.y }))]; return <div className="board-outline-list">{entries.map((ent) => (<button key={ent.id} type="button" className="board-outline-entry"><span className="board-outline-label">{ent.label}</span><span className="board-outline-tag">{ent.tag}</span></button>))}</div>; }
  function renderComments() { if (!board) return null; return board.comments.map((c, idx) => (<div key={idx} className="board-comment-entry"><div className="board-comment-meta"><span className="board-comment-author">{c.author}</span><span className="board-comment-time">{c.time}</span></div><p className="board-comment-text">{c.text}</p></div>)); }
  function submitBoardComment(e) {
    if (!canEditBoard(boardStateRef.current, actorIdRef.current)) return false; e.preventDefault(); if (!canEditBoard(boardStateRef.current, actorId)) return false; const input = document.getElementById('boardCommentInput'); if (!input) return false; const text = input.value.trim(); if (!text || !board) return false; const comments = [...board.comments, { author: boardsOnServer ? (viewer?.name || actorId) : 'ME (คุณ)', text, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }]; const next = touchBoard({ ...boardStateRef.current, comments }); if (!saveCurrentBoard(next)) return false; setBoard(next); input.value = ''; return true; }
  function renderStickerSVG(name) {
    const map = {
      check: (<><circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2.4" fill="none" /><path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="2.4" fill="none" /></>),
      star: (<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill="currentColor" />),
      bulb: (<><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" fill="none" stroke="currentColor" strokeWidth="2.2" /><path d="M9 18h6" fill="none" stroke="currentColor" strokeWidth="2.2" /><path d="M10 22h4" fill="none" stroke="currentColor" strokeWidth="2.2" /></>),
      alert: (<><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" fill="none" stroke="currentColor" strokeWidth="2.2" /><line x1="12" y1="9" x2="12" y2="13" stroke="currentColor" strokeWidth="2.2" /><line x1="12" y1="17" x2="12.01" y2="17" stroke="currentColor" strokeWidth="2.2" /></>),
      flag: (<><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" fill="none" stroke="currentColor" strokeWidth="2.2" /><line x1="4" y1="22" x2="4" y2="15" stroke="currentColor" strokeWidth="2.2" /></>),
      thumb: (<><path d="M7 10v12" fill="none" stroke="currentColor" strokeWidth="2.2" /><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2h0a3.13 3.13 0 0 1 3 3.88Z" fill="none" stroke="currentColor" strokeWidth="2.2" /></>),
      pin: (<><line x1="12" y1="17" x2="12" y2="22" stroke="currentColor" strokeWidth="2.2" /><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z" fill="none" stroke="currentColor" strokeWidth="2.2" /></>),
      bolt: (<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" fill="currentColor" />),
    };
    return <svg className="board-sticker-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">{map[name] || map.star}</svg>;
  }
}
