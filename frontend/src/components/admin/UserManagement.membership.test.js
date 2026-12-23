import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MembershipTree } from './UserManagement';
import UserManagement from './UserManagement';
import { useLoad, api } from '../../utils/api';
import { useLoginSession } from '../../utils/session';
jest.mock('../../utils/api', () => ({ useLoad: jest.fn(), api: { put: jest.fn(), post: jest.fn() } }));
jest.mock('../../utils/session', () => ({ useLoginSession: jest.fn() }));

window.IS_REACT_ACT_ENVIRONMENT = true;
const org = {
  divisions: [{ id: 'div-a', name: 'Division A' }, { id: 'div-b', name: 'Division B' }],
  sections: [
    { id: 'sec-a', name: 'Section A', divisionId: 'div-a' },
    { id: 'sec-b', name: 'Section B', divisionId: 'div-a' },
    { id: 'sec-c', name: 'Section C', divisionId: 'div-b' },
  ],
  teams: [
    { id: 'team-a', name: 'Team A', sectionId: 'sec-a', memberEmployeeIds: [] },
    { id: 'team-b', name: 'Team B', sectionId: 'sec-b', memberEmployeeIds: [] },
    { id: 'team-c', name: 'Team C', sectionId: 'sec-c', memberEmployeeIds: [] },
  ],
};
function TreeProbe({ initialSections = ['sec-a', 'sec-b', 'sec-c'], initialTeams = ['team-a', 'team-b', 'team-c'] }) {
  const [sections, setSections] = React.useState(initialSections);
  const [teams, setTeams] = React.useState(initialTeams);
  return <><MembershipTree org={org} sectionIds={sections} teamIds={teams} onChange={(next) => { setSections(next.sectionIds); setTeams(next.teamIds); }} />
    <output data-testid="selection">{JSON.stringify({ sections, teams })}</output></>;
}
function mount(element) {
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container); act(() => root.render(element));
  return { container, unmount() { act(() => root.unmount()); container.remove(); } };
}
const selection = (view) => JSON.parse(view.container.querySelector('[data-testid="selection"]').textContent);

test('selecting a Team selects its parent Section', () => {
  const view = mount(<TreeProbe initialSections={[]} initialTeams={[]} />);
  try { act(() => view.container.querySelector('#user-team-team-a').click()); expect(selection(view)).toEqual({ sections: ['sec-a'], teams: ['team-a'] }); }
  finally { view.unmount(); }
});

test('deselecting a Section removes its selected Teams but preserves unrelated memberships', () => {
  const view = mount(<TreeProbe />);
  try { act(() => view.container.querySelector('#user-section-sec-a').click()); expect(selection(view)).toEqual({ sections: ['sec-b', 'sec-c'], teams: ['team-b', 'team-c'] }); }
  finally { view.unmount(); }
});

test('deselecting a Team leaves its parent Section selected', () => {
  const view = mount(<TreeProbe />);
  try { act(() => view.container.querySelector('#user-team-team-a').click()); expect(selection(view)).toEqual({ sections: ['sec-a', 'sec-b', 'sec-c'], teams: ['team-b', 'team-c'] }); }
  finally { view.unmount(); }
});

test('editing employees displays team-derived Sections and preserves direct memberships and primary Section', () => {
  const employee = { id: 'emp-020', name: 'Thitikan Bunserm', position: '', email: '', role: 'USER', sectionIds: ['dept-1', 'dept-5'], departmentId: 'dept-1', isActive: true };
  const realOrg = {
    divisions: [{ id: 'div-1', name: 'MECHA1' }, { id: 'div-2', name: 'MECHA2' }],
    sections: [{ id: 'dept-1', name: 'Production', divisionId: 'div-1' }, { id: 'dept-2', name: 'Electrical', divisionId: 'div-1' }, { id: 'dept-5', name: 'Docs', divisionId: 'div-2' }],
    teams: [
      { id: 'team-001', name: 'IT', sectionId: 'dept-1', memberEmployeeIds: ['emp-020'] },
      { id: 'team-003', name: 'Electrical', sectionId: 'dept-2', memberEmployeeIds: ['emp-020'] },
    ],
  };
  useLoginSession.mockReturnValue({ employeeId: 'admin', user: { userid: 'admin', role: 'ADMIN' } });
  useLoad.mockImplementation((url) => ({ data: url === '/users' ? [employee] : url === '/departments' ? realOrg.sections : url === '/teams' ? realOrg.teams : [], loading: false, error: null, reload: jest.fn() }));
  const view = mount(<UserManagement />);
  try {
    act(() => view.container.querySelector('button[aria-label="แก้ไข Thitikan Bunserm"]').click());
    expect(document.querySelector('#user-section-dept-1').checked).toBe(true);
    expect(document.querySelector('#user-section-dept-2').checked).toBe(true);
    expect(document.querySelector('#user-section-dept-5').checked).toBe(true);
    expect(document.querySelector('#user-team-team-003').checked).toBe(true);
    expect(document.querySelector('#user-primary-section').value).toBe('dept-1');
  } finally { view.unmount(); }
});
