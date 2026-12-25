// frontend/src/utils/boardStore.js — Frontend-only board persistence for the Boards module.
//
// Limitations (must be documented in UI/reporting where relevant):
// - Data lives in browser localStorage on this device/browser profile only.
// - No cross-user, cross-device, or real-time synchronization.
// - "Shared With Me" / "Public Boards" / collaborator roles are local UI metadata only;
//   they do NOT enforce real access control or sharing.
// - Clearing browser storage removes boards.
//
// โหมด api (utils/dataSource.js): ข้อจำกัดข้างบนไม่ใช้ — บอร์ดเก็บใน DB ผ่าน backend/routes/boards.js
//   ใช้ฟังก์ชัน *Remote ข้างล่าง (คืน Promise) · สิทธิ์จริงที่ server: เห็น = เจ้าของ / คนที่เชิญ / public · แก้ = เจ้าของ / เชิญแบบแก้ไขได้
//   board ที่ได้จาก server มี version (กันเขียนทับ — ไม่ตรง = 409) + canEdit / isOwner ของผู้ใช้ปัจจุบัน
import { api } from './api';
import { isApiMode } from './dataSource';

export const boardsOnServer = isApiMode;
//
// Project linking: a board keeps a single optional `projectId` string that references a real
// Project id. resolveBoardProject() classifies it as none / linked / unavailable against an
// already access-filtered project list. The stored value is never rewritten or dropped here —
// resolution is derived at render time so legacy or orphaned links survive untouched.

// Exported so surfaces that listen for cross-tab updates (ProjectBoardsPanel) match the same
// key instead of duplicating the literal.
export const BOARD_STORAGE_KEY = 'mecha.boards.v1';

const STORAGE_KEY = BOARD_STORAGE_KEY;
let lastBoardReadFailed = false;
let lastBoardDataMalformed = false;

// A failed read must never be followed by a write of an assumed-empty collection.
export function boardStorageReadFailed() { return lastBoardReadFailed; }

function safeParse(raw) {
  try {
    const parsed = JSON.parse(raw);
    return { boards: Array.isArray(parsed) ? parsed : [], malformed: raw !== null && !Array.isArray(parsed) };
  } catch {
    return { boards: [], malformed: raw !== null };
  }
}

// A stored array can be corrupted by hand-editing, a legacy shape, or another tool writing the key.
// Anything that is not a plain object cannot be a board and would throw during render (`null.projectId`),
// so it is dropped from the in-memory list. The stored payload itself is left untouched until the user
// saves, so no data is silently rewritten just by opening a page.
function isBoardLike(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function loadBoards() {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = safeParse(window.localStorage.getItem(STORAGE_KEY));
    lastBoardReadFailed = false;
    lastBoardDataMalformed = parsed.malformed;
    return parsed.boards.filter(isBoardLike);
  } catch {
    lastBoardReadFailed = true;
    return [];
  }
}

export function saveBoards(boards) {
  if (typeof window === 'undefined' || lastBoardReadFailed || lastBoardDataMalformed) return false;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.isArray(boards) ? boards : []));
    return true;
  } catch {
    // Quota or privacy mode; callers must not report persistence success.
    return false;
  }
}

// Update a single board against the latest stored list, avoiding stale in-memory list replacement.
export function updateStoredBoard(board) {
  if (!board || !normalizeBoardId(board.id)) return { ok: false, reason: 'invalid-board' };
  const result = readLatestBoards();
  if (!result.ok) return result;
  const latest = result.boards;
  const index = latest.findIndex((entry) => normalizeBoardId(entry.id) === normalizeBoardId(board.id));
  if (index < 0) return { ok: false, reason: 'not-found' };
  const next = [...latest];
  next[index] = board;
  return saveBoards(next) ? { ok: true, boards: next } : { ok: false, reason: 'write-failed' };
}


function readLatestBoards() {
  const boards = loadBoards();
  if (lastBoardReadFailed) return { ok: false, reason: 'read-failed' };
  if (lastBoardDataMalformed) return { ok: false, reason: 'malformed-data' };
  return { ok: true, boards };
}

export function addStoredBoard(board) {
  if (!board || !normalizeBoardId(board.id)) return { ok: false, reason: 'invalid-board' };
  const result = readLatestBoards();
  if (!result.ok) return result;
  if (result.boards.some((entry) => normalizeBoardId(entry.id) === normalizeBoardId(board.id))) return { ok: false, reason: 'already-exists' };
  const next = [board, ...result.boards];
  return saveBoards(next) ? { ok: true, boards: next } : { ok: false, reason: 'write-failed' };
}

export function removeStoredBoard(boardId, actorId) {
  const result = readLatestBoards();
  if (!result.ok) return { ...result, removed: false };
  const deletion = deleteBoardByIdForActor(result.boards, boardId, actorId);
  if (!deletion.removed) return { ok: true, removed: false, boards: result.boards };
  if (!saveBoards(deletion.boards)) return { ok: false, reason: 'write-failed', removed: false };
  return { ok: true, removed: true, boards: deletion.boards };
}

export function createBoardId() {
  return `board-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

// ── Board ids ────────────────────────────────────────────────────────────────
// A board id is used verbatim in `/boards/:boardId`. Anything that cannot be a real stored id
// (missing, blank, the literal strings "undefined"/"null", or a non-string/number shape) must never
// reach a URL — otherwise the app links to `/boards/undefined` and shows a canvas for a board that
// does not exist. Validation happens here so every surface (overview, workspace panel, canvas route)
// applies the same rule; ids themselves are never rewritten.
const BOARD_ID_PATTERN = /^[A-Za-z0-9._:~-]{1,120}$/;

export function normalizeBoardId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const id = String(value).trim();
  if (!id) return '';
  if (id === 'undefined' || id === 'null') return '';
  return BOARD_ID_PATTERN.test(id) ? id : '';
}

export function isValidBoardId(value) {
  return normalizeBoardId(value) !== '';
}

// → '/boards/<id>' for a usable id, otherwise the overview. Never '/boards/undefined'.
export function boardPath(boardId) {
  const id = normalizeBoardId(boardId);
  return id ? `/boards/${encodeURIComponent(id)}` : '/boards';
}

// Removes exactly one board from a list and leaves every other entry (and the stored shape) untouched.
// Returns `removed: false` when the id does not match, so a stale route can never delete a different board.
export function deleteBoardById(boards, boardId) {
  const list = Array.isArray(boards) ? boards : [];
  const id = normalizeBoardId(boardId);
  if (!id) return { removed: false, boards: list };
  const next = list.filter((board) => normalizeBoardId(board && board.id) !== id);
  return { removed: next.length !== list.length, boards: next };
}

// ── Local UI ownership ───────────────────────────────────────────────────────
// Boards are stored in this browser only. `ownerId` matches the current actor id; this is UI gating
// for a local mock, NOT server-side authorisation — there is no backend session or permission check.
// A board with no owner metadata is not treated as owned, so an unknown actor cannot delete it.
// โหมด api: server บอกสิทธิ์มากับบอร์ดแล้ว (isOwner / canEdit จาก backend/services/boardRules.js) — ใช้ค่านั้นตรง ๆ
export function isOwnedByActor(board, actorId) {
  if (!board || typeof board !== 'object') return false;
  if (boardsOnServer && typeof board.isOwner === 'boolean') return board.isOwner;
  const owner = String(board.ownerId || '').trim();
  const actor = String(actorId || '').trim();
  return owner !== '' && owner === actor;
}

// Shared display rules for locally stored boards.
export function canEditBoard(board, actorId) {
  if (!board) return false;
  if (boardsOnServer && typeof board.canEdit === 'boolean') return board.canEdit;
  if (isOwnedByActor(board, actorId)) return true;
  const actor = String(actorId || '');
  return Boolean(actor && Array.isArray(board.collaborators)
    && board.collaborators.some((person) => String(person?.userId || person?.user || '') === actor && person?.role === 'edit'));
}

export function canViewBoard(board, actorId) {
  if (!board) return false;
  if (boardsOnServer) return true; // server ส่งมาเฉพาะบอร์ดที่เห็นได้
  const actor = String(actorId || '');
  return board.visibility === 'public' || isOwnedByActor(board, actorId)
    || Boolean(actor && Array.isArray(board.collaborators)
      && board.collaborators.some((person) => String(person?.userId || person?.user || '') === actor));
}

// Ownership-aware variant of deleteBoardById: an unowned/mismatched board is left in the list untouched.
export function deleteBoardByIdForActor(boards, boardId, actorId) {
  const list = Array.isArray(boards) ? boards : [];
  const id = normalizeBoardId(boardId);
  const target = list.find((board) => normalizeBoardId(board && board.id) === id);
  if (!target || !isOwnedByActor(target, actorId)) return { removed: false, boards: list };
  return deleteBoardById(list, id);
}

export function createObjectId(prefix = 'obj') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createBlankBoard({ title = 'Untitled board', visibility = 'private', projectId = '', ownerId = '' } = {}) {
  const now = new Date().toISOString();
  return {
    id: createBoardId(),
    title: String(title || 'Untitled board').trim() || 'Untitled board',
    visibility: visibility === 'public' ? 'public' : 'private',
    projectId: projectId ? String(projectId) : '',
    ownerId: ownerId ? String(ownerId) : '',
    createdAt: now,
    updatedAt: now,
    collaborators: [], // local metadata only; not real access control
    comments: [],
    groups: [],
    items: [],
    connectors: [],
    viewport: { panX: 0, panY: 0, scale: 1 },
  };
}

export function touchBoard(board) {
  return { ...board, updatedAt: new Date().toISOString() };
}

export function boardMatchesProject(board, project) {
  if (!board || !project) return false;
  return String(board.projectId || '') === String(project.id);
}

// ── โหมด api ────────────────────────────────────────────────────────────────
// รายการ = หัวบอร์ด (ไม่มี items / groups — หน้ารวมไม่ต้องโหลดรูปทั้งก้อน)
export const listBoardsRemote = () => api.get('/boards');
export const getBoardRemote = (id) => api.get(`/boards/${encodeURIComponent(id)}`);
export const createBoardRemote = (board) => api.post('/boards', board);
// ส่งทั้งบอร์ดพร้อม version ที่โหลดมา → คืนบอร์ดฉบับ server (version ใหม่) · 409 = มีคนแก้ก่อน
export const saveBoardRemote = (board, version) => api.put(`/boards/${encodeURIComponent(board.id)}`, { ...board, version });
export const deleteBoardRemote = (id) => api.del(`/boards/${encodeURIComponent(id)}`);

// สร้าง / ลบ ใช้ได้ทั้งสองโหมด (หน้ารวม · แผงในโปรเจกต์ · แคนวาส) → { ok, error?, boards? } · boards มีเฉพาะ mock
export async function createBoardAnywhere(board) {
  if (!boardsOnServer) return addStoredBoard(board);
  try { await createBoardRemote(board); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; }
}
export async function deleteBoardAnywhere(boardId, actorId) {
  if (!boardsOnServer) return removeStoredBoard(boardId, actorId);
  try { await deleteBoardRemote(boardId); return { ok: true, removed: true }; } catch (err) { return { ok: false, removed: false, error: err.message }; }
}

// ── Project integration ──────────────────────────────────────────────────────
// Board→Project resolution is derived, never stored: these helpers classify an existing
// projectId against a project list and must not mutate the board or the list.

// Board projectIds are strings while Project ids in the app are numbers, so normalise one
// side before comparing — callers should not have to know which type they hold.
// Only null/undefined/blank collapse to ''; `0` is a real id and must survive.
export function normalizeProjectId(value) {
  if (value === null || value === undefined) return '';
  const normalized = String(value).trim();
  return normalized === '' ? '' : normalized;
}

// → { state: 'none',        project: null }  board is standalone
// → { state: 'linked',      project }        projectId matches a project in the supplied list
// → { state: 'unavailable', project: null }  projectId is set but the project is absent from
//                                            the list — deleted, or private and out of the
//                                            viewer's scope. Those two cases are deliberately
//                                            not distinguished: this layer only ever receives
//                                            the projects the viewer may see, so it cannot tell
//                                            them apart without guessing.
export function resolveBoardProject(projectId, projects) {
  const normalized = normalizeProjectId(projectId);
  if (!normalized) return { state: 'none', project: null };
  const list = Array.isArray(projects) ? projects : [];
  const project = list.find((candidate) => boardMatchesProject({ projectId: normalized }, candidate)) || null;
  return project ? { state: 'linked', project } : { state: 'unavailable', project: null };
}

// Boards belonging to one project, most recently updated first. Falls back to createdAt when
// updatedAt is missing or unparseable so legacy boards do not all sink to the bottom.
export function boardsOfProject(boards, projectId) {
  const normalized = normalizeProjectId(projectId);
  if (!normalized) return [];
  const list = Array.isArray(boards) ? boards : [];
  const timeOf = (board) => {
    const updated = Date.parse((board && board.updatedAt) || '');
    if (!Number.isNaN(updated)) return updated;
    const created = Date.parse((board && board.createdAt) || '');
    return Number.isNaN(created) ? 0 : created;
  };
  return list
    .filter((board) => boardMatchesProject(board, { id: normalized }))
    .sort((a, b) => timeOf(b) - timeOf(a));
}
