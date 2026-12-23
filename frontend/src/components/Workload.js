// frontend/src/components/Workload.js — ภาระงานของทีม: ใครงานเกิน / หนัก / ว่าง (แต้มตามขนาดงานที่ยังเหลือ เทียบค่ากลางทีม)
//
// กฎวัดอยู่ที่ utils/workload.js (memberWorkloadSummary) ที่เดียว — หน้าหลักและหน้ารายงานใช้กฎเดียวกัน
// กรองทีมแล้ว = เทียบค่ากลางภายในทีมนั้น
// คลิกคน → กางงานค้างของคนนั้น เรียงจากเร่งสุด → คลิกงาน → เปิดในแผงงานของโปรเจกต์
// (เปลี่ยนผู้รับผิดชอบทำที่แผงงาน — ไม่มีทางโอนงานซ้ำในหน้านี้)
// เดิมหน้านี้คิดจากชั่วโมงวางแผน ÷ เวลาทำงาน แต่ไม่มีงานไหนกรอกชั่วโมง ทุกคนเลยขึ้น 0% — เลิกใช้แล้ว
import React, { useMemo, useState } from 'react';
import { Card, Col, Form, Row } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';
import { useLoad } from '../utils/api';
import { deadlineEntriesForView, deadlineRoleFor, isValidDateKey, memberWorkloadSummary, taskDeadlineStatus, TASK_SIZE_POINTS } from '../utils/workload';
import useLocalDay from '../utils/useLocalDay';
import { WORKLOAD_LEVEL_LABELS, taskSizeLabel, taskStatusLabel } from '../utils/labels';
import { TaskBlockedBadge, TaskStatusBadge } from './TaskBadges';
import './workload.css';
import { toLocalDateKey } from '../utils/localDate';
import { formatDateDisplay, useEmployeeDateFormat } from '../utils/datePreferences';

const LEVELS = ['over', 'heavy', 'normal', 'free'];
const thaiDate = (value, format) => formatDateDisplay(value, format);

const DEADLINE_LABELS = { overdue: 'เลยกำหนด', today: 'วันนี้', soon: 'ใกล้ถึงกำหนด', upcoming: 'กำหนดส่ง', undated: 'ยังไม่ระบุกำหนดส่ง' };
export function uniqueDeadlineTasks(rows) {
  const tasksById = new Map();
  rows.flatMap((row) => row.tasks).forEach((task) => {
    if (!tasksById.has(String(task.id))) tasksById.set(String(task.id), task);
  });
  return [...tasksById.values()];
}

export function deadlineTaskSummary(tasks) {
  return {
    overdue: tasks.filter((task) => task.deadlineStatus === 'overdue').length,
    withinWeek: tasks.filter((task) => ['today', 'soon'].includes(task.deadlineStatus)).length,
    total: tasks.length,
  };
}

export function resolveDeadlineResponsibleEmployees(task, employees) {
  const employeeById = new Map(employees.map((employee) => [String(employee.id), employee]));
  const roles = new Map();
  if (task.assigneeId != null) roles.set(String(task.assigneeId), 'owner');
  (task.collaborators || []).forEach((id) => {
    const key = String(id);
    if (!roles.has(key)) roles.set(key, 'collaborator');
  });
  return [...roles].map(([id, role]) => ({ employee: employeeById.get(id), role }))
    .filter(({ employee }) => employee);
}

export function WorkloadLevelBadge({ level }) {
  return <span className={`workload-level workload-level-${level}`} data-level={level}>{WORKLOAD_LEVEL_LABELS[level]}</span>;
}

function MemberTasks({ row, today, onOpen, dateFormat }) {
  if (!row.tasks.length) return <p className="workload-member-empty">ไม่มีงานค้าง</p>;
  return (
    <ul className="workload-member-tasks" aria-label={`งานค้างของ ${row.employee.name}`}>
      {row.tasks.map((task) => {
        const overdue = task.dueDate && task.dueDate < today;
        const role = { owner: 'รับผิดชอบ', helper: 'ร่วมงาน', review: 'รอเขาตรวจ' }[task.role];
        return (
          <li key={task.id}>
            <button type="button" onClick={() => onOpen(task)}>
              <span className="workload-task-title">{task.title} <TaskBlockedBadge task={task} /><span className="workload-task-points">{taskSizeLabel(task.size)} · {task.points} แต้ม</span></span>
              <span className="workload-task-meta">
                {task.projectName} · {taskStatusLabel(task.status)} · {role}
                {task.dueDate && <> · <span className={overdue ? 'text-danger fw-semibold' : ''}>{overdue ? 'เลยกำหนด ' : 'ส่ง '}{thaiDate(task.dueDate, dateFormat)}</span></>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function DeadlineTask({ task, onOpen, dateFormat, projectName, responsibleEmployees, employees }) {
  const dateText = isValidDateKey(task.dueDate) ? thaiDate(task.dueDate, dateFormat) : DEADLINE_LABELS.undated;
  return <button type="button" className={`workload-deadline-task deadline-${task.deadlineStatus}`} onClick={() => onOpen(task)}>
    <span className="workload-deadline-main">
      <strong>{task.title}</strong><TaskBlockedBadge task={task} />
      <small className="workload-deadline-project">{projectName || 'ไม่ระบุโปรเจกต์'}</small>
      <span className="workload-deadline-responsible" aria-label="ผู้รับผิดชอบงาน">
        {responsibleEmployees.map(({ employee, role }) => <span className="workload-deadline-person" key={`${role}:${employee.id}`}>
          <b>{role === 'owner' ? 'ผู้รับผิดชอบหลัก' : 'ผู้ร่วมงาน'}:</b> {employee.name}
        </span>)}
        {task.status === 'pending_review' && task.reviewerId != null && <span className="workload-deadline-person workload-deadline-reviewer">
          <b>ผู้ตรวจ:</b> {employees.find((person) => String(person.id) === String(task.reviewerId))?.name || 'ไม่ระบุ'}
        </span>}
      </span>
    </span>
    <span className="workload-deadline-meta"><span className={`workload-deadline-label deadline-label-${task.deadlineStatus}`}>{DEADLINE_LABELS[task.deadlineStatus]}</span><b>{dateText}</b><TaskStatusBadge task={task} /></span>
  </button>;
}


export default function Workload() {
  // peopleInView = เฉพาะคนที่ผู้ใช้ปัจจุบันมีสิทธิ์เห็น (utils/access.js) · tasks / projects ถูกกรองตามสิทธิ์มาแล้ว
  const { data: employeesData } = useLoad('/employees');
  const { data: projectsData } = useLoad('/projects');
  const { data: tasksData, loading, error } = useLoad('/tasks');
  const { data: teamsData } = useLoad('/teams');
  const employees = useMemo(() => (Array.isArray(employeesData) ? employeesData.filter((person) => person.isActive !== false) : []), [employeesData]);
  const tasks = useMemo(() => (Array.isArray(tasksData) ? tasksData : []), [tasksData]);
  const projects = useMemo(() => (Array.isArray(projectsData) ? projectsData : []), [projectsData]);
  const teams = useMemo(() => (Array.isArray(teamsData) ? teamsData : []), [teamsData]);
  const [dateFormat] = useEmployeeDateFormat();
  const navigate = useNavigate();
  const [teamId, setTeamId] = useState('all');
  const [projectId, setProjectId] = useState('all');
  const [search, setSearch] = useState('');
  const [view, setView] = useState('people'); // Existing Workload presentation mode.
  const [deadlineView, setDeadlineView] = useState('people'); // Deadline layout selector.
  const [pageView, setPageView] = useState('workload'); // 'workload' | 'deadlines'
  const [expandedId, setExpandedId] = useState(null);
  const now = useLocalDay();
  const today = toLocalDateKey(now);

  const teamOf = useMemo(() => {
    const map = new Map();
    teams.forEach((team) => (team.memberEmployeeIds || []).forEach((id) => map.set(String(id), team)));
    return map;
  }, [teams]);

  // ทั้งบริษัท (มุมมองตามทีม) · เฉพาะทีมที่เลือก (มุมมองรายคน — ค่ากลางคิดในทีมนั้น)
  const allRows = useMemo(() => memberWorkloadSummary(employees, tasks, { now, projectId }).rows, [employees, tasks, now, projectId]);
  const scoped = useMemo(() => {
    const team = teams.find((item) => String(item.id) === teamId);
    const memberIds = team ? new Set((team.memberEmployeeIds || []).map(String)) : null;
    return memberWorkloadSummary(employees.filter((person) => !memberIds || memberIds.has(String(person.id))), tasks, { now, projectId });
  }, [employees, tasks, now, projectId, teamId, teams]);
  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return scoped.rows.filter((row) => !query || row.employee.name.toLowerCase().includes(query));
  }, [scoped, search]);
  const teamRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return allRows.filter((row) => !query || row.employee.name.toLowerCase().includes(query));
  }, [allRows, search]);
  const visibleTeams = teams
    .filter((team) => teamId === 'all' || String(team.id) === teamId)
    .map((team) => {
      const memberIds = new Set((team.memberEmployeeIds || []).map(String));
      return { team, members: teamRows.filter((row) => memberIds.has(String(row.employee.id))) };
    })
    .filter(({ members }) => !search.trim() || members.length > 0);
  const maxPoints = Math.max(1, ...rows.map((row) => row.points));
  const weekEndDate = new Date(now);
  weekEndDate.setDate(weekEndDate.getDate() + 7);
  const weekEnd = toLocalDateKey(weekEndDate);
  const deadlinePeople = employees.filter((person) => {
    const query = search.trim().toLowerCase();
    const belongsToTeam = teamId === 'all' || teams.some((team) => String(team.id) === teamId
      && (team.memberEmployeeIds || []).some((id) => String(id) === String(person.id)));
    return belongsToTeam && (!query || person.name.toLowerCase().includes(query));
  });
  const projectById = new Map(projects.map((project) => [String(project.id), project]));
  const deadlineRows = useMemo(() => deadlinePeople.map((employee) => {
    const employeeId = String(employee.id);
    const entries = [];
    tasks.forEach((task) => {
      if (task.status === 'completed' || (projectId !== 'all' && String(task.projectId) !== String(projectId))) return;
      const role = deadlineRoleFor(task, employeeId);
      if (!role) return;
      const status = taskDeadlineStatus(task, today, weekEnd);
      const responsibleEmployees = resolveDeadlineResponsibleEmployees(task, employees);
      entries.push({ ...task, deadlineStatus: status, responsibleEmployees });
    });
    entries.sort((a, b) => {
      const aValid = isValidDateKey(a.dueDate);
      const bValid = isValidDateKey(b.dueDate);
      if (aValid && bValid) return a.dueDate.localeCompare(b.dueDate) || String(a.title).localeCompare(String(b.title));
      if (aValid) return -1;
      if (bValid) return 1;
      return String(a.title).localeCompare(String(b.title));
    });
    return { employee, tasks: entries };
  }), [deadlinePeople, tasks, projectId, today, weekEnd, employees]);
  const selectedTeams = teams.filter((team) => teamId === 'all' || String(team.id) === teamId);
  const deadlineTeamRows = selectedTeams.map((team) => ({
    team,
    members: deadlineRows.filter((row) => (team.memberEmployeeIds || []).some((id) => String(id) === String(row.employee.id))),
  })).filter(({ members }) => members.some((row) => row.tasks.length > 0));
  const selectedTeamMemberIds = new Set(selectedTeams.flatMap((team) => (team.memberEmployeeIds || []).map(String)));
  const unassignedTeamMembers = deadlineRows.filter((row) => !selectedTeamMemberIds.has(String(row.employee.id)));
  const taskDeadlineEntries = uniqueDeadlineTasks(deadlineRows);
  const deadlineEntries = deadlineView === 'tasks' ? taskDeadlineEntries : deadlineEntriesForView(deadlineRows, teams, teamId, deadlineView);
  const deadlineSummary = deadlineTaskSummary(deadlineEntries);
  const hasRenderedDeadlines = deadlineEntries.length > 0;

  const count = (level) => rows.filter((row) => row.level === level).length;
  const openTask = (task) => navigate(`/projects/${task.projectId}`, { state: { openTaskId: task.id } });

  return (
    <div className="workload-page">
      {loading && <p role="status">กำลังโหลดภาระงาน...</p>}
      {error && <p className="text-danger" role="alert">{error}</p>}
      <div className="mb-3">
        <h1 className="page-title mb-1">{pageView === 'workload' ? 'ภาระงานของทีม (Workload)' : 'กำหนดส่งงานของทีม'}</h1>
        {pageView === 'workload' && <p className="text-muted small mb-0">
          ภาระ = แต้มของงานที่ยังเหลือ: งานเล็ก {TASK_SIZE_POINTS.small} · กลาง {TASK_SIZE_POINTS.medium} · ใหญ่ {TASK_SIZE_POINTS.large} แต้ม
          หักส่วนที่ติ๊กเช็กลิสต์แล้ว (ร่วมทำนับครึ่ง · รอเขาตรวจนับ ¼) แล้วเทียบกับค่ากลางของทีม — งานเกิน = 2 เท่าของค่ากลางขึ้นไป · งานหนัก = 1.5 เท่า หรือมีงานเลยกำหนด
        </p>}
      </div>

      <div className="btn-group workload-page-toggle mb-3" role="group" aria-label="มุมมองหน้า">
        <button type="button" className={`btn btn-sm ${pageView === 'workload' ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={pageView === 'workload'} onClick={() => setPageView('workload')}>ภาระงาน</button>
        <button type="button" className={`btn btn-sm ${pageView === 'deadlines' ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={pageView === 'deadlines'} onClick={() => setPageView('deadlines')}>กำหนดส่ง</button>
      </div>


      {pageView === 'workload' && <><Row className="g-3 mb-3">
        {[
          ['สมาชิก', rows.length, 'text-primary'],
          [WORKLOAD_LEVEL_LABELS.over, count('over'), count('over') ? 'text-danger' : 'text-ink'],
          [WORKLOAD_LEVEL_LABELS.heavy, count('heavy'), count('heavy') ? 'text-warning' : 'text-ink'],
          [WORKLOAD_LEVEL_LABELS.free, count('free'), 'text-ink'],
        ].map(([label, value, tone]) => (
          <Col xs={6} lg={3} key={label}>
            <Card className="border-0 shadow-sm p-3 h-100 workload-kpi" data-kpi={label}>
              <span className="small text-muted fw-medium">{label}</span>
              <span className={`h3 fw-bold mb-0 ${tone}`}>{value}</span>
            </Card>
          </Col>
        ))}
      </Row>

      <Card className="border-0 shadow-sm">
        <Card.Body>
          <div className="workload-toolbar">
            <Form.Select size="sm" value={teamId} onChange={(event) => setTeamId(event.target.value)} aria-label="กรองทีม"><option value="all">ทุกทีม</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</Form.Select>
            <Form.Select size="sm" value={projectId} onChange={(event) => setProjectId(event.target.value)} aria-label="กรองโปรเจกต์"><option value="all">ทุกโปรเจกต์</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</Form.Select>
            <Form.Control size="sm" placeholder="ค้นหาชื่อ..." value={search} onChange={(event) => setSearch(event.target.value)} aria-label="ค้นหาสมาชิก" />
            <div className="btn-group workload-view-toggle" role="group" aria-label="มุมมอง"><button type="button" className={`btn btn-sm ${view === 'people' ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={view === 'people'} onClick={() => setView('people')}>รายคน</button><button type="button" className={`btn btn-sm ${view === 'teams' ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={view === 'teams'} onClick={() => setView('teams')}>ตามทีม</button></div>
          </div>
          {view === 'people' ? (
            rows.length === 0 ? <p className="text-muted small mb-0">ไม่พบสมาชิกตามตัวกรอง</p> : (
              <div className="workload-table" role="table" aria-label="ภาระงานรายคน">
                <div className="workload-table-head" role="row">
                  <span role="columnheader">สมาชิก</span>
                  <span role="columnheader">ภาระงาน</span>
                  <span role="columnheader">แต้ม (ค่ากลางทีม {scoped.median})</span>
                  <span role="columnheader" className="num">ค้าง</span>
                  <span role="columnheader" className="num">เลยกำหนด</span>
                  <span role="columnheader" className="num">ส่งใน 7 วัน</span>
                  <span role="columnheader" className="num">รอเขาตรวจ</span>
                  <span role="columnheader" className="num">ติดปัญหา</span>
                </div>
                {rows.map((row) => {
                  const expanded = expandedId === row.employee.id;
                  return (
                    <div key={row.employee.id} className={`workload-member${expanded ? ' is-expanded' : ''}`} role="rowgroup">
                      <button type="button" className="workload-member-row" role="row" aria-expanded={expanded} onClick={() => setExpandedId(expanded ? null : row.employee.id)}>
                        <span role="cell" className="workload-member-name">
                          <strong>{row.employee.name}</strong>
                          <small>{teamOf.get(String(row.employee.id))?.name || row.employee.position || ''}</small>
                        </span>
                        <span role="cell" className="workload-member-level">
                          <WorkloadLevelBadge level={row.level} />
                          {row.level !== 'normal' && <small>{row.reasons[0]}</small>}
                        </span>
                        <span role="cell" className="workload-points" data-label="แต้ม">
                          <b>{row.points}</b>
                          <span className="workload-points-track" aria-hidden="true">
                            <span className={`workload-points-fill level-${row.level}`} style={{ width: `${(row.points / maxPoints) * 100}%` }} />
                            {scoped.median > 0 && <span className="workload-points-median" style={{ left: `${Math.min(100, (scoped.median / maxPoints) * 100)}%` }} title={`ค่ากลางทีม ${scoped.median}`} />}
                          </span>
                        </span>
                        <span role="cell" className="num" data-label="ค้าง">{row.open}{row.helping ? <small> +{row.helping} ร่วม</small> : null}</span>
                        <span role="cell" className={`num${row.overdue ? ' text-danger fw-semibold' : ''}`} data-label="เลยกำหนด">{row.overdue}</span>
                        <span role="cell" className="num" data-label="ส่งใน 7 วัน">{row.dueThisWeek}</span>
                        <span role="cell" className="num" data-label="รอเขาตรวจ">{row.toReview}</span>
                        <span role="cell" className={`num${row.blocked ? ' text-danger fw-semibold' : ''}`} data-label="ติดปัญหา">{row.blocked}</span>
                      </button>
                      {expanded && <MemberTasks row={row} today={today} onOpen={openTask} dateFormat={dateFormat} />}
                    </div>
                  );
                })}
              </div>
            )
          ) : visibleTeams.length === 0 ? (
            <p className="text-muted small mb-0">ไม่พบสมาชิกตามตัวกรอง</p>
          ) : (
            <Row className="g-3">
              {visibleTeams.map(({ team, members }) => (
                  <Col md={6} xl={4} key={team.id}>
                    <div className="workload-team-card">
                      <div className="d-flex justify-content-between align-items-baseline">
                        <h2 className="workload-team-card-name">{team.name}</h2>
                        <span className="workload-team-card-emp">{members.length} คน</span>
                      </div>
                      <div className="workload-team-levels">
                        {LEVELS.map((level) => (
                          <span key={level}><WorkloadLevelBadge level={level} /> <b>{members.filter((row) => row.level === level).length}</b></span>
                        ))}
                      </div>
                      <p className="small text-muted mb-2">ภาระรวม {Math.round(members.reduce((sum, row) => sum + row.points, 0) * 10) / 10} แต้ม · เลยกำหนด {members.reduce((sum, row) => sum + row.overdue, 0)} งาน</p>
                      <ul className="workload-team-members">
                        {members.map((row) => <li key={row.employee.id} className="workload-team-member"><span>{row.employee.name}</span><WorkloadLevelBadge level={row.level} /></li>)}
                      </ul>
                    </div>
                  </Col>
              ))}
            </Row>
          )}

        </Card.Body>
      </Card></>}
      {pageView === 'deadlines' && <Card className="border-0 shadow-sm"><Card.Body>
        <div className="workload-toolbar">
          <Form.Select size="sm" value={teamId} onChange={(event) => setTeamId(event.target.value)} aria-label="กรองทีม"><option value="all">ทุกทีม</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</Form.Select>
          <Form.Select size="sm" value={projectId} onChange={(event) => setProjectId(event.target.value)} aria-label="กรองโปรเจกต์"><option value="all">ทุกโปรเจกต์</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</Form.Select>
          <Form.Control size="sm" placeholder="ค้นหาชื่อ..." value={search} onChange={(event) => setSearch(event.target.value)} aria-label="ค้นหาสมาชิก" />
          <div className="btn-group workload-view-toggle" role="group" aria-label="มุมมอง"><button type="button" className={`btn btn-sm ${deadlineView === 'people' ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={deadlineView === 'people'} onClick={() => setDeadlineView('people')}>รายคน</button><button type="button" className={`btn btn-sm ${deadlineView === 'teams' ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={deadlineView === 'teams'} onClick={() => setDeadlineView('teams')}>ตามทีม</button><button type="button" className={`btn btn-sm ${deadlineView === 'tasks' ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={deadlineView === 'tasks'} onClick={() => setDeadlineView('tasks')}>ตามงาน</button></div>
        </div>
        <div className="workload-deadline-view"><Row className="g-3 mb-3">
          {[['งานเลยกำหนด', deadlineSummary.overdue, 'text-danger'], ['ครบกำหนดภายใน 7 วัน', deadlineSummary.withinWeek, 'text-primary'], ['งานที่แสดงทั้งหมด', deadlineSummary.total, 'text-ink']].map(([label, value, tone]) => <Col xs={12} sm={4} key={label}><Card className="border-0 shadow-sm p-3 h-100 workload-kpi"><span className="small text-muted fw-medium">{label}</span><span className={`h3 fw-bold mb-0 ${tone}`}>{value}</span></Card></Col>)}
        </Row>{!hasRenderedDeadlines ? <p className="text-muted small mb-0" role="status">ไม่พบงานตามตัวกรอง</p> : deadlineView === 'tasks' ? <div className="workload-deadline-task-groups">{taskDeadlineEntries.map((task) => <DeadlineTask key={task.id} task={task} onOpen={openTask} dateFormat={dateFormat} projectName={projectById.get(String(task.projectId))?.name} responsibleEmployees={task.responsibleEmployees} employees={employees} />)}</div> : deadlineView === 'people' ? <div className="workload-deadline-groups">
          {deadlineRows.filter((row) => row.tasks.length > 0).map(({ employee, tasks: employeeTasks }) => <section className="workload-deadline-group" key={employee.id} aria-label={`กำหนดส่งของ ${employee.name}`}><h2>{employee.name}<small>{(teams.filter((team) => (team.memberEmployeeIds || []).some((id) => String(id) === String(employee.id))).map((team) => team.name).join(', ')) || employee.position || ''}</small></h2>{employeeTasks.map((task) => <DeadlineTask key={`${employee.id}:${task.id}`} task={task} onOpen={openTask} dateFormat={dateFormat} projectName={projectById.get(String(task.projectId))?.name} responsibleEmployees={task.responsibleEmployees} employees={employees} />)}</section>)}
        </div> : <div className="workload-deadline-groups">
          {deadlineTeamRows.map(({ team, members }) => <section className="workload-deadline-group" key={team.id} aria-label={`กำหนดส่งทีม ${team.name}`}><h2>{team.name}</h2>{members.filter((row) => row.tasks.length > 0).map(({ employee, tasks: employeeTasks }) => <div className="workload-deadline-member" key={employee.id}><h3>{employee.name}</h3>{employeeTasks.map((task) => <DeadlineTask key={`${employee.id}:${task.id}`} task={task} onOpen={openTask} dateFormat={dateFormat} projectName={projectById.get(String(task.projectId))?.name} responsibleEmployees={task.responsibleEmployees} employees={employees} />)}</div>)}</section>)}
          {unassignedTeamMembers.some((row) => row.tasks.length > 0) && <section className="workload-deadline-group" aria-label="กำหนดส่งของพนักงานไม่สังกัดทีม"><h2>ไม่สังกัดทีม</h2>{unassignedTeamMembers.filter((row) => row.tasks.length > 0).map(({ employee, tasks: employeeTasks }) => <div className="workload-deadline-member" key={employee.id}><h3>{employee.name}</h3>{employeeTasks.map((task) => <DeadlineTask key={`${employee.id}:${task.id}`} task={task} onOpen={openTask} dateFormat={dateFormat} projectName={projectById.get(String(task.projectId))?.name} responsibleEmployees={task.responsibleEmployees} employees={employees} />)}</div>)}</section>}
        </div>}</div>
      </Card.Body></Card>}
    </div>
  );
}
