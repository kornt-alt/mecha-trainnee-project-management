// frontend/src/utils/boardNavigation.test.js — "leave the board" routing decisions (Phase: Exit/Delete).
//
// Pure module, so every entry point can be asserted without a browser:
//   overview origin → back to the overview (filters kept)
//   project origin  → back to that project workspace
//   no origin       → board's own project, else the overview
// Never an open redirect, never back into the board.
import {
  BOARD_ORIGIN_STATE_KEY,
  boardExitLabel,
  boardOriginState,
  readBoardOrigin,
  resolveBoardDeleteDestination,
  resolveBoardExit,
} from './boardNavigation';

describe('boardOriginState / readBoardOrigin', () => {
  it('stamps an overview origin and keeps the filter query', () => {
    const state = boardOriginState('overview', { from: '/boards?project=5' });
    expect(state[BOARD_ORIGIN_STATE_KEY]).toEqual({ kind: 'overview', from: '/boards?project=5' });
    expect(readBoardOrigin(state)).toEqual({ kind: 'overview', from: '/boards?project=5', projectId: '' });
  });

  it('stamps a project origin with its project id', () => {
    const state = boardOriginState('project', { projectId: 5, from: '/projects/5' });
    expect(readBoardOrigin(state)).toEqual({ kind: 'project', projectId: '5', from: '/projects/5' });
  });

  it('rejects an unknown kind', () => {
    expect(boardOriginState('bogus', {})).toBeNull();
  });

  it('ignores foreign or malformed state', () => {
    expect(readBoardOrigin(undefined)).toBeNull();
    expect(readBoardOrigin(null)).toBeNull();
    expect(readBoardOrigin({})).toBeNull();
    expect(readBoardOrigin({ [BOARD_ORIGIN_STATE_KEY]: 'nope' })).toBeNull();
    expect(readBoardOrigin({ [BOARD_ORIGIN_STATE_KEY]: { kind: 'other' } })).toBeNull();
  });

  it('drops the literal strings "undefined"/"null" instead of using them as ids', () => {
    expect(readBoardOrigin({ [BOARD_ORIGIN_STATE_KEY]: { kind: 'project', projectId: 'undefined' } }))
      .toEqual({ kind: 'project', projectId: '', from: '' });
  });

  it('also reads an already-resolved origin (the form the canvas keeps in a ref)', () => {
    expect(readBoardOrigin({ kind: 'project', projectId: '1', from: '/projects/1' }))
      .toEqual({ kind: 'project', projectId: '1', from: '/projects/1' });
  });

  it('reads the origin out of React Router 7 history.state, where state is nested under "usr"', () => {
    const raw = { usr: { [BOARD_ORIGIN_STATE_KEY]: { kind: 'project', projectId: '1' } }, key: 'x', idx: 1 };
    const flattened = { ...raw, ...raw.usr };
    expect(resolveBoardExit({ origin: readBoardOrigin(flattened), boardProjectId: '1', historyState: flattened }))
      .toMatchObject({ to: '/projects/1', reason: 'project' });
  });
});

describe('resolveBoardExit', () => {
  it('sends an overview-origin visit back to the overview, keeping its filter', () => {
    const exit = resolveBoardExit({
      origin: boardOriginState('overview', { from: '/boards?project=6' }),
      historyState: { idx: 3 },
    });
    expect(exit).toMatchObject({ to: '/boards?project=6', reason: 'overview' });
  });

  it('never keeps an arbitrary path in an overview origin (no open redirect)', () => {
    const exit = resolveBoardExit({
      origin: { [BOARD_ORIGIN_STATE_KEY]: { kind: 'overview', from: '/evil.example/x' } },
      historyState: {},
    });
    expect(exit.to).toBe('/boards');
    expect(exit.reason).toBe('overview');
  });

  it('sends a project-origin visit back to that project workspace', () => {
    const exit = resolveBoardExit({
      origin: boardOriginState('project', { projectId: 1 }),
      historyState: { idx: 4 },
    });
    expect(exit).toMatchObject({ to: '/projects/1', reason: 'project' });
  });

  it('falls back to browser history when no origin was stamped but history exists', () => {
    const exit = resolveBoardExit({ origin: null, historyState: { idx: 2 } });
    expect(exit).toMatchObject({ to: null, reason: 'history' });
  });

  it('falls back to the board project on a direct URL with no history', () => {
    const exit = resolveBoardExit({ origin: null, boardProjectId: '5', historyState: { idx: 0 } });
    expect(exit).toMatchObject({ to: '/projects/5', reason: 'projectFallback' });
  });

  it('falls back to the overview on a standalone board opened directly', () => {
    const exit = resolveBoardExit({ origin: null, boardProjectId: '', historyState: {} });
    expect(exit).toMatchObject({ to: '/boards', reason: 'overviewFallback' });
  });

  it('prefers the stamped project origin over a project fallback from the board', () => {
    const exit = resolveBoardExit({
      origin: boardOriginState('project', { projectId: 6 }),
      boardProjectId: '1',
      historyState: { idx: 0 },
    });
    expect(exit.to).toBe('/projects/6');
  });
});

describe('resolveBoardDeleteDestination', () => {
  it('uses the project context after deleting a project-linked board', () => {
    const dest = resolveBoardDeleteDestination({
      origin: boardOriginState('project', { projectId: 1 }),
      boardProjectId: '1',
    });
    expect(dest.to).toBe('/projects/1');
  });

  it('uses the overview after deleting a standalone board', () => {
    const dest = resolveBoardDeleteDestination({ origin: null, boardProjectId: '' });
    expect(dest.to).toBe('/boards');
  });

  it('never returns a path that points back at a board route', () => {
    for (const dest of [
      resolveBoardDeleteDestination({ boardProjectId: '' }),
      resolveBoardDeleteDestination({ boardProjectId: '1' }),
      resolveBoardDeleteDestination({ origin: boardOriginState('overview', { from: '/boards?project=1' }) }),
    ]) {
      expect(dest.to.startsWith('/boards/')).toBe(false);
    }
  });
});

describe('boardExitLabel', () => {
  it('names the destination project when known', () => {
    expect(boardExitLabel('project', 'เว็บไซต์องค์กร Mecha 2026')).toContain('เว็บไซต์องค์กร Mecha 2026');
  });

  it('describes the overview destination otherwise', () => {
    expect(boardExitLabel('overview')).toContain('รวมบอร์ด');
    expect(boardExitLabel('overviewFallback')).toContain('รวมบอร์ด');
  });
});
