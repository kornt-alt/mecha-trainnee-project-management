// frontend/src/utils/boardOwnership.test.js — Board delete ownership gating (local UI rule).
//
// Boards live in browser localStorage. The ownerId check is UI gating for mock data, never a claim of
// real server-side authorisation; a board with no owner metadata must not be deletable either.
import { deleteBoardByIdForActor, isOwnedByActor } from './boardStore';

const board = (id, ownerId) => ({ id, title: id, ownerId });

describe('isOwnedByActor', () => {
  it('matches the stored ownerId to the current actor', () => {
    expect(isOwnedByActor(board('b1', 'emp-001'), 'emp-001')).toBe(true);
    expect(isOwnedByActor(board('b1', 'emp-008'), 'emp-001')).toBe(false);
  });

  it('does not treat missing metadata or an unknown actor as ownership', () => {
    expect(isOwnedByActor(board('b1', ''), 'emp-001')).toBe(false);
    expect(isOwnedByActor(board('b1', 'emp-001'), '')).toBe(false);
    expect(isOwnedByActor(null, 'emp-001')).toBe(false);
    expect(isOwnedByActor(board('b1', 'emp-001'), null)).toBe(false);
  });
});

describe('deleteBoardByIdForActor', () => {
  const boards = [board('mine', 'emp-001'), board('theirs', 'emp-008'), board('legacy')];

  it('removes only the owned board and preserves the other entries', () => {
    const result = deleteBoardByIdForActor(boards, 'mine', 'emp-001');
    expect(result.removed).toBe(true);
    expect(result.boards.map((b) => b.id)).toEqual(['theirs', 'legacy']);
    // The original list is untouched (callers persist the returned list explicitly).
    expect(boards.map((b) => b.id)).toEqual(['mine', 'theirs', 'legacy']);
  });

  it('refuses to delete a board belonging to another actor', () => {
    const result = deleteBoardByIdForActor(boards, 'theirs', 'emp-001');
    expect(result.removed).toBe(false);
    expect(result.boards).toBe(boards);
  });

  it('refuses a board without owner metadata', () => {
    const result = deleteBoardByIdForActor(boards, 'legacy', 'emp-001');
    expect(result.removed).toBe(false);
    expect(result.boards).toBe(boards);
  });

  it('does nothing for a missing or invalid id, even if the actor owns another board', () => {
    for (const id of ['', null, 'undefined', 'ghost']) {
      const result = deleteBoardByIdForActor(boards, id, 'emp-001');
      expect(result.removed).toBe(false);
      expect(result.boards).toBe(boards);
    }
  });
});
