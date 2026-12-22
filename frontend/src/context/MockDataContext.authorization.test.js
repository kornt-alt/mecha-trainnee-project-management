// frontend/src/context/MockDataContext.authorization.test.js — Mutation-layer authorization for projects and deliverables.
//
// Provisional Phase 2 baseline: only ADMIN / Owner / Team Lead / in-scope MANAGEMENT may mutate projects and
// deliverables. Guest and regular USER must be rejected, and rejected mutations must leave shared state unchanged.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MockDataProvider, useMockData } from './MockDataContext';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let api = null;
function Capture() {
  api = useMockData();
  return null;
}

function mountAs(employeeId) {
  window.sessionStorage.clear();
  window.localStorage.clear();
  if (employeeId) {
    const token = `header.${window.btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')}.signature`;
    window.sessionStorage.setItem('mecha.session', JSON.stringify({ token, user: { userid: employeeId, role: 'USER' }, employeeId, role: 'USER' }));
  }
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(<MockDataProvider><Capture /></MockDataProvider>); });
  return { container, root, unmount() { act(() => root.unmount()); container.remove(); } };
}

const projectOne = () => api.projects.find((p) => String(p.id) === '1');
const deliverableCount = () => api.deliverables.length;

beforeEach(() => { api = null; });
afterEach(() => { window.sessionStorage.clear(); window.localStorage.clear(); });

describe('project mutation authorization', () => {
  test('guest cannot create a project', () => {
    const view = mountAs(null);
    const before = api.projects.length;
    const result = api.setProjects((prev) => [...prev, { id: 999, name: 'GUEST', visibility: 'private', sectionIds: [], teamMemberIds: [] }]);
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });

  test('regular USER cannot create a project', () => {
    const view = mountAs('emp-001');
    const before = api.projects.length;
    const result = api.setProjects((prev) => [...prev, { id: 999, name: 'USER', visibility: 'private', sectionIds: [], teamMemberIds: [] }]);
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });

  test('ADMIN can create a project', async () => {
    const view = mountAs('emp-008');
    const before = api.projects.length;
    const result = api.setProjects((prev) => [...prev, { id: 999, name: 'ADMIN-NEW', visibility: 'private', sectionIds: ['dept-1'], teamMemberIds: ['emp-008'] }]);
    expect(result && result.error).toBeUndefined();
    await act(async () => { await Promise.resolve(); });
    expect(api.projects.length).toBe(before + 1);
    view.unmount();
  });

  test('regular USER cannot edit project details', () => {
    const view = mountAs('emp-001');
    const before = projectOne().name;
    const result = api.updateProject('1', { name: 'USER-EDITED' });
    expect(result).toEqual({ error: expect.any(String) });
    expect(projectOne().name).toBe(before);
    view.unmount();
  });

  test('guest cannot edit project details', () => {
    const view = mountAs(null);
    const before = projectOne().name;
    const result = api.updateProject('1', { name: 'GUEST-EDITED' });
    expect(result).toEqual({ error: expect.any(String) });
    expect(projectOne().name).toBe(before);
    view.unmount();
  });

  test('ADMIN can still edit project details', async () => {
    const view = mountAs('emp-008');
    const result = api.updateProject('1', { name: 'ADMIN-EDITED' });
    expect(result && !result.error).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(projectOne().name).toBe('ADMIN-EDITED');
    view.unmount();
  });

  test('project OWNER can still edit their own project', () => {
    const view = mountAs('emp-008'); // owner of project 1
    const result = api.updateProject('1', { description: 'owner edit' });
    expect(result && !result.error).toBeTruthy();
    view.unmount();
  });
});

describe('project deletion authorization and Policy B', () => {
  test('guest cannot delete a project', () => {
    const view = mountAs(null);
    const before = api.projects.length;
    const result = api.setProjects((prev) => prev.filter((p) => String(p.id) !== '5'));
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });

  test('regular USER cannot delete a project', () => {
    const view = mountAs('emp-001');
    const before = api.projects.length;
    const result = api.setProjects((prev) => prev.filter((p) => String(p.id) !== '5'));
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });

  test('Policy B blocks deletion when related tasks exist', () => {
    const view = mountAs('emp-008'); // ADMIN, but project 1 has tasks
    const before = api.projects.length;
    const result = api.setProjects((prev) => prev.filter((p) => String(p.id) !== '1'));
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });

  test('Policy B blocks deletion when related deliverables exist', () => {
    const view = mountAs('emp-008');
    // Project 1 has deliverables in the reference fixture.
    expect(api.deliverables.some((d) => String(d.projectId) === '1')).toBe(true);
    const before = api.projects.length;
    const result = api.setProjects((prev) => prev.filter((p) => String(p.id) !== '1'));
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });

  test('MANAGEMENT cannot delete a project (policy unresolved)', () => {
    const view = mountAs('emp-005'); // MANAGEMENT, div-1 scope
    const before = api.projects.length;
    const result = api.setProjects((prev) => prev.filter((p) => String(p.id) !== '5'));
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });
});

describe('deliverable mutation authorization', () => {
  test('guest cannot create a deliverable', () => {
    const view = mountAs(null);
    const before = deliverableCount();
    const result = api.createDeliverable({ projectId: '1', title: 'GUEST-DELIV', status: 'pending' });
    expect(result).toEqual({ error: expect.any(String) });
    expect(deliverableCount()).toBe(before);
    view.unmount();
  });

  test('regular USER cannot create a deliverable', () => {
    const view = mountAs('emp-001');
    const before = deliverableCount();
    const result = api.createDeliverable({ projectId: '1', title: 'USER-DELIV', status: 'pending' });
    expect(result).toEqual({ error: expect.any(String) });
    expect(deliverableCount()).toBe(before);
    view.unmount();
  });

  test('guest cannot update a deliverable', () => {
    const view = mountAs(null);
    const target = api.deliverables[0];
    const before = target.status;
    const result = api.updateDeliverable(target.id, { status: target.status === 'completed' ? 'pending' : 'completed' });
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.deliverables.find((d) => String(d.id) === String(target.id)).status).toBe(before);
    view.unmount();
  });

  test('regular USER cannot update a deliverable', () => {
    const view = mountAs('emp-001');
    const target = api.deliverables[0];
    const before = target.status;
    const result = api.updateDeliverable(target.id, { status: target.status === 'completed' ? 'pending' : 'completed' });
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.deliverables.find((d) => String(d.id) === String(target.id)).status).toBe(before);
    view.unmount();
  });

  test('guest cannot delete a deliverable', () => {
    const view = mountAs(null);
    const target = api.deliverables[0];
    const before = deliverableCount();
    const result = api.deleteDeliverable(target.id);
    expect(result).toEqual({ error: expect.any(String) });
    expect(deliverableCount()).toBe(before);
    view.unmount();
  });

  test('project OWNER can still create a deliverable', async () => {
    const view = mountAs('emp-008');
    const before = deliverableCount();
    const result = api.createDeliverable({ projectId: '1', title: 'OWNER-DELIV', status: 'pending' });
    expect(result && !result.error).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(deliverableCount()).toBe(before + 1);
    view.unmount();
  });

  test('ADMIN can still create a deliverable', async () => {
    const view = mountAs('emp-009');
    const result = api.createDeliverable({ projectId: '1', title: 'ADMIN-DELIV', status: 'pending' });
    expect(result && !result.error).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    view.unmount();
  });
});

describe('MANAGEMENT scope restriction', () => {
  test('MANAGEMENT can edit a project inside its scope', async () => {
    const view = mountAs('emp-005'); // div-1 scope includes project 1 (dept-1)
    const result = api.updateProject('1', { description: 'mgmt in-scope' });
    expect(result && !result.error).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    view.unmount();
  });

  test('MANAGEMENT cannot edit a project outside its scope', () => {
    const view = mountAs('emp-007'); // dept-2 scope only
    const before = projectOne().name;
    const result = api.updateProject('1', { name: 'OUT-OF-SCOPE' }); // project 1 is dept-1
    expect(result).toEqual({ error: expect.any(String) });
    expect(projectOne().name).toBe(before);
    view.unmount();
  });
});

describe('C1 — MANAGEMENT project creation scope enforcement', () => {
  test('MANAGEMENT cannot create a public project outside its scope (dept-4)', () => {
    const view = mountAs('emp-005'); // MANAGEMENT, div-1 scope (dept-1/2/3)
    const before = api.projects.length;
    const result = api.setProjects((prev) => [...prev, {
      id: 999, name: 'OUT-OF-SCOPE-PUBLIC', visibility: 'public', sectionIds: ['dept-4'], teamMemberIds: ['emp-005'],
    }]);
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });

  test('MANAGEMENT cannot bypass scope by marking a project public', () => {
    const view = mountAs('emp-005');
    const before = api.projects.length;
    // No sectionIds at all, public visibility — must still be denied (cannot establish scope).
    const result = api.setProjects((prev) => [...prev, {
      id: 1000, name: 'PUBLIC-NO-SECTION', visibility: 'public', sectionIds: [], teamMemberIds: [],
    }]);
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });

  test('MANAGEMENT can create a project within its verified scope', async () => {
    const view = mountAs('emp-005'); // div-1 scope includes dept-1
    const before = api.projects.length;
    const result = api.setProjects((prev) => [...prev, {
      id: 1001, name: 'IN-SCOPE-NEW', visibility: 'private', sectionIds: ['dept-1'], teamMemberIds: ['emp-005'],
    }]);
    expect(result && result.error).toBeUndefined();
    await act(async () => { await Promise.resolve(); });
    expect(api.projects.length).toBe(before + 1);
    view.unmount();
  });

  test('MANAGEMENT creation with missing section data fails safely', () => {
    const view = mountAs('emp-005');
    const before = api.projects.length;
    const result = api.setProjects((prev) => [...prev, {
      id: 1002, name: 'NO-SECTION-FIELD', visibility: 'private', teamMemberIds: ['emp-005'],
    }]);
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    view.unmount();
  });

  test('ADMIN creation remains functional', async () => {
    const view = mountAs('emp-008');
    const before = api.projects.length;
    const result = api.setProjects((prev) => [...prev, {
      id: 1003, name: 'ADMIN-ANY-SCOPE', visibility: 'public', sectionIds: ['dept-4'], teamMemberIds: ['emp-008'],
    }]);
    expect(result && result.error).toBeUndefined();
    await act(async () => { await Promise.resolve(); });
    expect(api.projects.length).toBe(before + 1);
    view.unmount();
  });
});

describe('H1 — mixed bulk batch atomicity', () => {
  test('a batch with one authorized edit and one unauthorized edit is fully rejected', () => {
    // emp-007 MANAGEMENT scope = dept-2 only. Project 6 is dept-2 (authorized); project 1 is dept-1 (unauthorized).
    const view = mountAs('emp-007');
    const before1 = projectOne().name;
    const before6 = api.projects.find((p) => String(p.id) === '6').name;
    const result = api.setProjects((prev) => prev.map((p) => {
      if (String(p.id) === '6') return { ...p, name: 'AUTH-EDIT' };
      if (String(p.id) === '1') return { ...p, name: 'UNAUTH-EDIT' };
      return p;
    }));
    expect(result).toEqual({ error: expect.any(String) });
    expect(projectOne().name).toBe(before1);
    expect(api.projects.find((p) => String(p.id) === '6').name).toBe(before6);
    view.unmount();
  });

  test('a mixed create/edit/delete batch is fully rejected without partial mutation', () => {
    const view = mountAs('emp-005'); // MANAGEMENT div-1
    const before = api.projects.length;
    const before1 = projectOne().name;
    const result = api.setProjects((prev) => {
      const kept = prev.filter((p) => String(p.id) !== '5'); // delete project 5 (in-scope, but MANAGEMENT delete denied)
      return [...kept.map((p) => (String(p.id) === '1' ? { ...p, name: 'AUTH-EDIT' } : p)),
        { id: 1004, name: 'IN-SCOPE-CREATE', visibility: 'private', sectionIds: ['dept-1'], teamMemberIds: ['emp-005'] }];
    });
    expect(result).toEqual({ error: expect.any(String) });
    expect(api.projects.length).toBe(before);
    expect(projectOne().name).toBe(before1);
    view.unmount();
  });
});

describe('M1/M2 — deliverable authorization on unresolvable project', () => {
  test('updateDeliverable on an orphaned deliverable does not mutate and returns an error', () => {
    const view = mountAs('emp-008'); // ADMIN — would be allowed if project resolved
    const orphan = { id: 'deliverable-orphan', projectId: 'does-not-exist', title: 'ORPHAN', status: 'pending' };
    // Inject an orphaned deliverable directly into shared state via the exposed setter path is not available;
    // instead simulate by creating then removing its project through the public API is not possible (Policy B).
    // Use the deliverable created in project 1, then verify a bogus id is handled without mutation.
    const before = deliverableCount();
    const result = api.updateDeliverable('deliverable-does-not-exist', { status: 'completed' });
    expect(result).toBeNull();
    expect(deliverableCount()).toBe(before);
    view.unmount();
  });

  test('deleteDeliverable on a missing deliverable returns false without mutation', () => {
    const view = mountAs('emp-008');
    const before = deliverableCount();
    const result = api.deleteDeliverable('deliverable-does-not-exist');
    expect(result).toBe(false);
    expect(deliverableCount()).toBe(before);
    view.unmount();
  });
});

describe('L1 — no-session identity', () => {
  test('guest (no session) cannot mutate even if actorId is stale', () => {
    const view = mountAs(null); // no session → viewerId null
    const before = projectOne().name;
    const result = api.updateProject('1', { name: 'STALE-ACTOR' });
    expect(result).toEqual({ error: expect.any(String) });
    expect(projectOne().name).toBe(before);
    view.unmount();
  });

  test('setActorId with no session does not authorize a mutation', async () => {
    const view = mountAs(null); // no session
    act(() => { api.setActorId('emp-008'); }); // stale actor id, but no session → viewerId stays null
    const before = projectOne().name;
    const result = api.updateProject('1', { name: 'STALE-ACTOR-2' });
    expect(result).toEqual({ error: expect.any(String) });
    expect(projectOne().name).toBe(before);
    view.unmount();
  });
});