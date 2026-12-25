// frontend/src/utils/boardNavigation.js — Where "leave the board" goes, derived from how the user arrived.
//
// The canvas is a full-screen route (/boards/:boardId) that can be reached from three places:
//   1. Boards Overview        → go back to the overview, keeping its filters (?project=…)
//   2. a Project Workspace    → go back to that project's workspace
//   3. a direct URL / refresh → no usable history; fall back to the board's own project, else the overview
//
// This module is pure so the routing decision can be unit-tested without a browser history. The caller
// supplies React Router's `location.state` / history state and the board being viewed.

// Stamped by BoardsOverview / ProjectBoardsPanel when they navigate into a board, so the canvas knows
// the origin even when the browser history is empty (e.g. the tab was opened directly on a board URL).
export const BOARD_ORIGIN_STATE_KEY = 'boardOrigin';

function safeString(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).trim();
  return text === 'undefined' || text === 'null' ? '' : text;
}

// Builds the router state callers pass when opening a board.
// kind: 'overview' | 'project'
export function boardOriginState(kind, { projectId = '', from = '' } = {}) {
  if (kind !== 'overview' && kind !== 'project') return null;
  const origin = { kind };
  const project = safeString(projectId);
  if (project) origin.projectId = project;
  const path = safeInternalPath(from);
  if (path) origin.from = path;
  return { [BOARD_ORIGIN_STATE_KEY]: origin };
}

// Reads an origin out of arbitrary router/history state without trusting its shape.
// Accepts both a raw router state (`{ boardOrigin: {...} }`) and an already-resolved origin
// (`{ kind, projectId, from }`), because callers keep the resolved form in a ref after the first read.
export function readBoardOrigin(state) {
  if (!state || typeof state !== 'object') return null;
  const wrapped = state[BOARD_ORIGIN_STATE_KEY];
  const raw = wrapped && typeof wrapped === 'object' ? wrapped : state;
  const kind = raw.kind === 'project' ? 'project' : raw.kind === 'overview' ? 'overview' : '';
  if (!kind) return null;
  return { kind, projectId: safeString(raw.projectId), from: safeInternalPath(raw.from) };
}

// Only internal app paths are honoured — anything else would turn the Exit button into an open redirect.
function safeInternalPath(value) {
  const path = safeString(value);
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return '';
  return path;
}

// Overview URLs only ever keep their own query string (e.g. ?project=1), never an arbitrary path.
function overviewUrl(from) {
  const path = safeInternalPath(from);
  if (!path.startsWith('/boards')) return '/boards';
  const queryIndex = path.indexOf('?');
  if (queryIndex === -1) return '/boards';
  return `/boards${path.slice(queryIndex)}`;
}

// React Router's BrowserRouter keeps a monotonically increasing `idx` in history.state; 0 is the first
// entry of the session, so there is nothing in-app to go back to.
function hasPreviousHistoryEntry(historyState) {
  const idx = historyState && typeof historyState.idx === 'number' ? historyState.idx : null;
  return idx !== null && idx > 0;
}

// → { to: string | null, reason, passthrough }
// `to === null` means "use the browser's own back navigation".
// `passthrough` is the history.state to carry when navigating, so a second Exit keeps the same rule.
// reason: 'project' | 'overview' | 'history' | 'projectFallback' | 'overviewFallback'
export function resolveBoardExit({ origin, boardProjectId, historyState } = {}) {
  const resolvedOrigin = readBoardOrigin(origin);

  // 1. An explicit origin recorded when the board was opened — survives a refresh of the board URL.
  if (resolvedOrigin && resolvedOrigin.kind === 'project' && resolvedOrigin.projectId) {
    const to = `/projects/${encodeURIComponent(resolvedOrigin.projectId)}`;
    return { to, reason: 'project', passthrough: { [BOARD_ORIGIN_STATE_KEY]: { kind: 'project', projectId: resolvedOrigin.projectId } } };
  }
  if (resolvedOrigin && resolvedOrigin.kind === 'overview') {
    return { to: overviewUrl(resolvedOrigin.from), reason: 'overview', passthrough: { [BOARD_ORIGIN_STATE_KEY]: { kind: 'overview', from: resolvedOrigin.from } } };
  }

  // 2. A real in-app history entry exists (the user navigated here from somewhere inside the app),
  //    so plain "back" restores exactly the page and filters they came from.
  if (hasPreviousHistoryEntry(historyState)) {
    return { to: null, reason: 'history', passthrough: stripOrigin(historyState) };
  }

  // 3. Direct URL: the board's own project is the most useful context; otherwise the overview.
  const project = safeString(boardProjectId);
  if (project) {
    return { to: `/projects/${encodeURIComponent(project)}`, reason: 'projectFallback', passthrough: { [BOARD_ORIGIN_STATE_KEY]: { kind: 'project', projectId: project } } };
  }
  return { to: '/boards', reason: 'overviewFallback', passthrough: { [BOARD_ORIGIN_STATE_KEY]: { kind: 'overview' } } };
}

// history.state is shared with other features (scroll restoration, {usr, key, idx}); only our own key
// is removed so nothing else is disturbed.
function stripOrigin(historyState) {
  if (!historyState || typeof historyState !== 'object') return {};
  const { [BOARD_ORIGIN_STATE_KEY]: _origin, ...rest } = historyState;
  return rest;
}

// Label for the Exit control, so it states where it goes instead of a bare arrow.
export function boardExitLabel(reason, projectName) {
  if (reason === 'project' || reason === 'projectFallback') {
    return projectName ? `กลับไปยังโปรเจกต์ ${projectName}` : 'กลับไปยังโปรเจกต์';
  }
  if (reason === 'history') return 'กลับไปหน้าก่อนหน้า';
  return 'กลับไปหน้ารวมบอร์ด';
}

// Where a deleted board should land: the same context Exit would use, but never the board itself.
export function resolveBoardDeleteDestination({ origin, boardProjectId } = {}) {
  const exit = resolveBoardExit({ origin, boardProjectId, historyState: null });
  if (exit.to) return { to: exit.to, reason: exit.reason, passthrough: exit.passthrough };
  return { to: '/boards', reason: 'overviewFallback', passthrough: { [BOARD_ORIGIN_STATE_KEY]: { kind: 'overview' } } };
}
