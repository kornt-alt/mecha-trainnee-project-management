// frontend/src/context/MockDataContext.js — Shared in-memory Project Workspace records.
// สองโหมด (utils/dataSource.js): mock = ข้อมูลตัวอย่างใน memory (ค่าเริ่มต้น / Playwright)
//   api = โหลดจาก backend หลัง login (context/apiSync.js loadSnapshot) · กฎ mock ตัดสินทันทีแล้วส่งคำขอตามไปในคิว
//         การสร้าง (งาน / สิ่งส่งมอบ / ป้าย / ผู้ใช้) รอ server ตอบ → คืน Promise (ผู้เรียก await ได้ทั้งสองโหมด)
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CURRENT_USER, MOCK_ACTIVITIES, MOCK_DEPARTMENTS, MOCK_DELIVERABLES, MOCK_DIVISIONS, MOCK_EMPLOYEES, MOCK_TASKS, MOCK_PROJECTS_FALLBACK, MOCK_TEAMS, NOTIFICATIONS, applyTaskSync } from '../data/mockData';
import { resolveChecklistGroups } from '../utils/checklistGroups';
import { checklistProgressPercent } from '../utils/projectTrackingUtils';
import { taskStatusLabel } from '../utils/labels';
import { MOCK_PROJECT_COST_ITEMS } from '../data/mockProjectCosts';
import { USER_ROLES, canManageProject, canSeeProject, peopleInView, projectPeopleIds, projectRoleOf } from '../utils/access';
import { getLoginSession, useLoginSession } from '../utils/session';
import { findCurrentEmployee, setCurrentEmployees } from '../data/employeeStore';
import { isApiMode, DATA_SOURCE } from '../utils/dataSource';
import { api } from '../utils/api';
import { createSyncQueue, loadSnapshot, projectUpdateRequest, taskUpdateRequest } from './apiSync';
import { applyOrgSave, orgDeleteBlocker, validateOrgItem } from '../utils/orgRules';
import { reopenClosure } from '../utils/projectClosure';
import { statusLabel } from '../utils/config';

export const MockDataContext = createContext(null);

const now = () => new Date().toISOString();
const projectKey = (id) => String(id);
// รายชื่อพนักงานล่าสุด (state ใน Provider — จัดการได้จากหน้าจัดการผู้ใช้) · Provider อัปเดต data/employeeStore.js ทุก render
const findEmployee = findCurrentEmployee;
const employeeName = (id) => findEmployee(id)?.name || id;
const employeeExists = (id) => Boolean(findEmployee(id));
const MIN_PASSWORD = 6; // ต้องตรงกับ backend/services/auth.js
// สิทธิ์ตามโครงองค์กร (utils/access.js) ของผู้ใช้ปัจจุบัน — state = stateRef.current
const accessContext = (state) => ({ employees: state.employees, org: { divisions: state.divisions, sections: state.sections, teams: state.teams } });
// โหมด api เริ่มว่าง (รอโหลดจาก server) — โหมด mock เริ่มจากข้อมูลตัวอย่าง
const seed = (mockValue) => (isApiMode ? [] : mockValue);
const viewerOf = (state) => (state.viewerId ? state.employees.find((employee) => String(employee.id) === String(state.viewerId)) || null : null);
// จัดการโปรเจกต์ได้ (Owner / Lead / ADMIN / MANAGEMENT ในขอบเขต)
const managesProject = (state, project) => canManageProject(project, viewerOf(state), accessContext(state));
// ADMIN หรือ MANAGEMENT ในขอบเขต — ได้สิทธิ์เท่า Project Owner (ยกเว้นขั้นตอนปิดโปรเจกต์ที่เป็นหน้าที่ของ Owner / Lead ตัวจริง)
const ownsByScope = (state, project) => ['ADMIN', 'MANAGEMENT'].includes(viewerOf(state)?.role) && managesProject(state, project);
// ลบโปรเจกต์: Project Owner ตัวจริงหรือ ADMIN
const canDeleteProjectBy = (viewer, project) => Boolean(viewer) && viewer.isActive !== false
  && (viewer.role === 'ADMIN' || (Boolean(project?.managerId) && String(project.managerId) === String(viewer.id)));
const canWriteDeliverables = (viewer, project, ctx) => Boolean(viewer && project) && viewer.isActive !== false
  && (canManageProject(project, viewer, ctx) || projectPeopleIds(project).map(String).includes(String(viewer.id)));
const denyDeliverableMutation = (state, project) => {
  const viewer = viewerOf(state);
  if (!viewer || viewer.isActive === false) return { error: 'ต้องเข้าสู่ระบบก่อนดำเนินการ' };
  return canWriteDeliverables(viewer, project, accessContext(state)) ? null : { error: 'เฉพาะสมาชิกโปรเจกต์เท่านั้น' };
};
// ผู้ที่มีสิทธิ์จัดการโปรเจกต์ในโมดูลนี้ (ตรวจที่ชั้น mutation ทุกครั้ง ไม่พึ่ง UI) — guest / USER ถูกปฏิเสธเสมอ
// คืน { error } เมื่อไม่ได้รับอนุญาต (ค่า error เป็นข้อความไทยตาม convention เดิม) หรือ null เมื่อผ่าน
const denyProjectMutation = (state, project) => {
  const viewer = viewerOf(state);
  if (!viewer || viewer.isActive === false) return { error: 'ต้องเข้าสู่ระบบก่อนดำเนินการ' };
  if (!managesProject(state, project)) return { error: 'คุณไม่มีสิทธิ์จัดการโปรเจกต์นี้' };
  return null;
};
const taskStatuses = new Set(['not_started', 'in_progress', 'pending_review', 'completed']);
const taskSizes = new Set(['small', 'medium', 'large']); // ขนาดงาน (ไม่มีค่า = medium) → แต้มภาระงาน
const deliverableStatuses = new Set(['pending', 'in_progress', 'completed']);
// เจ้าของรายการเช็กลิสต์ = สมาชิกโปรเจกต์ หรือผู้กระทำเอง (ADMIN / Management ที่ไม่ได้เป็นสมาชิก)
const checklistOwnerAllowed = (ownerId, projectMembers, actorId) => Boolean(ownerId) && (projectMembers.has(String(ownerId)) || String(ownerId) === String(actorId));
const isValidDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const validAttachment = (item) => Boolean(item && String(item.name || '').trim() && String(item.category || '').trim()
  && Number.isFinite(Number(item.size || 0)) && Number(item.size || 0) >= 0);

function initialTasks() {
  return MOCK_TASKS.map((task) => ({
    ...task,
    collaborators: Array.isArray(task.collaborators) ? [...task.collaborators] : [],
    checklist: Array.isArray(task.checklist) ? task.checklist.map((item) => ({ ...item })) : [],
    assignmentHistory: Array.isArray(task.assignmentHistory) ? [...task.assignmentHistory] : [],
    reviewHistory: Array.isArray(task.reviewHistory) ? [...task.reviewHistory] : [],
    statusHistory: Array.isArray(task.statusHistory) ? task.statusHistory.map((entry) => ({ ...entry })) : [],
  }));
}

function taskEvents(previous, next, projectById, actorId, makeId) {
  const oldById = new Map(previous.map((task) => [String(task.id), task]));
  const newById = new Map(next.map((task) => [String(task.id), task]));
  const events = [];
  const add = (task, type, description, extra = {}) => events.push({
    id: makeId(), type, projectId: task.projectId, taskId: task.id,
    actorId, timestamp: now(), projectName: projectById.get(projectKey(task.projectId))?.name,
    description, ...extra,
  });

  next.forEach((task) => {
    const old = oldById.get(String(task.id));
    if (!old) {
      add(task, 'task_created', `สร้างงาน “${task.title}”`);
      return;
    }
    if (old.status !== task.status) add(task, 'task_status_changed', `เปลี่ยนสถานะ “${task.title}” จาก ${taskStatusLabel(old.status)} เป็น ${taskStatusLabel(task.status)}`);
    if (String(old.assigneeId) !== String(task.assigneeId)) add(task, 'task_assignee_changed', `เปลี่ยนผู้รับผิดชอบหลักของ “${task.title}”`);
    if (old.title !== task.title || old.description !== task.description || old.dueDate !== task.dueDate || old.priority !== task.priority) {
      add(task, 'task_updated', `แก้ไขรายละเอียดงาน “${task.title}”`);
    }
  });
  previous.forEach((task) => {
    if (!newById.has(String(task.id))) add(task, 'task_deleted', `ลบงาน “${task.title}”`);
  });
  return events;
}

export function MockDataProvider({ children }) {
  const [projectsState, setProjectsState] = useState(() => seed([...MOCK_PROJECTS_FALLBACK]));
  const [teamsState, setTeamsState] = useState(() => seed(MOCK_TEAMS.map((team) => ({ ...team, memberEmployeeIds: [...(team.memberEmployeeIds || [])] }))));
  // โครงองค์กร (Division / Section) — โหมด api โหลดจาก GET /org
  const [divisionsState, setDivisionsState] = useState(() => seed(MOCK_DIVISIONS));
  const [sectionsState, setSectionsState] = useState(() => seed(MOCK_DEPARTMENTS));
  // บัญชีผู้ใช้ (จัดการที่ /admin/users) — shape ตรงกับ GET /users
  const [employeesState, setEmployeesState] = useState(() => seed(MOCK_EMPLOYEES.map((employee) => ({ ...employee }))));
  setCurrentEmployees(employeesState);
  // คำขอสมัครใช้งานที่รอ ADMIN อนุมัติ (โหมด api — แยกจาก employees) · mock ไม่มี (ไม่มีหน้าสมัคร)
  const [pendingUsersState, setPendingUsersState] = useState([]);
  const pendingUsersRef = useRef(pendingUsersState);
  const session = useLoginSession();
  const notificationRecipientId = session?.employeeId;
  const [tasksState, setTasksState] = useState(() => seed(initialTasks()));
  const [deliverablesState, setDeliverablesState] = useState(() => seed(MOCK_DELIVERABLES.map((item) => ({ ...item }))));
  const [labelsState, setLabelsState] = useState([]);
  const [activityState, setActivityState] = useState(() => seed(MOCK_ACTIVITIES.map((event) => ({ ...event }))));
  const [notificationsState, setNotificationsState] = useState(() => seed([...NOTIFICATIONS]));
  // ความคิดเห็นของงาน — { [taskId]: { comments: [] } } (UX-09: เดิมอยู่ใน state ของหน้า หายเมื่อออกจากหน้า)
  // เลิกเก็บบันทึกเวลา (timeLogs) แล้ว — ระยะเวลาแต่ละสถานะคำนวณจาก task.statusHistory แทน
  const [taskWorkState, setTaskWorkState] = useState({});
  // ยอดใช้จ่ายรายเดือนต่อโปรเจกต์ — [{ projectId, month: 'YYYY-MM', amount }] (กราฟงบหน้าหลัก + กล่องงบในภาพรวมโปรเจกต์ + หน้ารายงาน)
  const [projectCostsState, setProjectCostsState] = useState(() => seed(MOCK_PROJECT_COST_ITEMS.map((item) => ({ ...item }))));
  // สถานะการซิงก์กับ server (โหมด api) — DataSyncBanner แสดง
  const [syncState, setSyncState] = useState({ loading: isApiMode, error: '', notice: '', lastSyncedAt: null });
  const [actorId, setActorState] = useState(() => session?.employeeId || CURRENT_USER.employeeId);
  // ผู้ชมสำหรับกฎการเห็น: ผู้เยี่ยมชม (ปิดหน้าต่าง login) หรือยังไม่ login = null → เห็นเฉพาะ public
  const viewerId = session?.employeeId ? actorId : null;
  const stateRef = useRef({ projects: projectsState, tasks: tasksState, deliverables: deliverablesState, labels: labelsState, activity: activityState, notifications: notificationsState, actorId, employees: employeesState, teams: teamsState, divisions: divisionsState, sections: sectionsState, viewerId });
  const sequenceRef = useRef(0);
  stateRef.current = { ...stateRef.current, projects: projectsState, tasks: tasksState, deliverables: deliverablesState, labels: labelsState, activity: activityState, notifications: notificationsState, actorId, employees: employeesState, teams: teamsState, divisions: divisionsState, sections: sectionsState, viewerId };

  const makeId = useCallback((prefix = 'evt') => `${prefix}-${++sequenceRef.current}`, []);
  const recordActivity = useCallback((event) => {
    const projects = stateRef.current.projects;
    const project = projects.find((item) => projectKey(item.id) === projectKey(event.projectId));
    const activity = {
      id: makeId('activity'),
      type: event.type || 'workspace_updated',
      projectId: event.projectId,
      projectName: event.projectName || project?.name || '',
      actorId: event.actorId || stateRef.current.actorId,
      timestamp: event.timestamp || now(),
      description: event.description || '',
      ...event,
    };
    stateRef.current.activity = [activity, ...stateRef.current.activity];
    setActivityState(stateRef.current.activity);
    return activity;
  }, [makeId]);

  const resetClosureReview = useCallback((projectId) => {
    const current = stateRef.current.projects.find((project) => projectKey(project.id) === projectKey(projectId));
    const closure = current?.closure;
    // ยกเลิกคำขอปิดที่รออนุมัติอยู่ — งาน / สิ่งส่งมอบเปลี่ยนหลังส่งแล้ว ข้อมูลที่ Team Lead จะอนุมัติไม่ตรงแล้ว
    if (!current || !closure || closure.status !== 'pending_approval') return;
    const nextClosure = { ...closure, status: 'draft', ownerReviewedAt: null, deliverablesReviewedAt: null, submittedAt: null, returnReason: null };
    const nextProjects = stateRef.current.projects.map((project) => projectKey(project.id) === projectKey(projectId) ? { ...project, closure: nextClosure } : project);
    stateRef.current.projects = nextProjects;
    setProjectsState(nextProjects);
    recordActivity({ projectId, type: 'project_closure_review_reset', description: 'ข้อมูลโปรเจกต์เปลี่ยนแปลง จึงต้องตรวจการปิดโปรเจกต์ใหม่' });
  }, [recordActivity]);

  const setActorId = useCallback((id) => {
    // โหมด api: รายชื่ออาจยังไม่โหลด — server ตรวจบัญชีจาก token เองทุกคำขอ
    if (!isApiMode && !employeeExists(id)) return false;
    stateRef.current.actorId = String(id);
    setActorState(String(id));
    return true;
  }, []);

  const addNotification = useCallback((notification) => {
    const item = { id: makeId('notification'), unread: true, ...notification };
    stateRef.current.notifications = [item, ...stateRef.current.notifications];
    setNotificationsState(stateRef.current.notifications);
    return item;
  }, [makeId]);
  // kind = 'comments' · entry มี actorId / timestamp มาจากหน้าเว็บ
  const addTaskWorkEntry = useCallback((taskId, kind, entry) => {
    if (kind !== 'comments' || !entry) return null;
    const key = String(taskId);
    setTaskWorkState((current) => {
      const existing = current[key] || { comments: [] };
      return { ...current, [key]: { ...existing, [kind]: [...existing[kind], entry] } };
    });
    return entry;
  }, []);
  // กรอกยอดจ่ายเดือนละ 1 ช่อง — Owner / Team Lead เท่านั้น · เดือนเดิมกรอกซ้ำ = แทนค่าเดิม (ไม่บวกเพิ่ม)
  const setProjectMonthlyCost = useCallback((projectId, month, amount) => {
    const project = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(projectId));
    const value = Number(amount);
    if (!project || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || '')) || !Number.isFinite(value) || value < 0) return null;
    if (!managesProject(stateRef.current, project)) return null;
    const entry = { projectId: project.id, month, amount: value };
    setProjectCostsState((current) => [...current.filter((item) => !(projectKey(item.projectId) === projectKey(projectId) && item.month === month)), entry]);
    recordActivity({ projectId: project.id, type: 'project_cost_recorded', description: `บันทึกยอดใช้จ่ายเดือน ${month} = ${value.toLocaleString('th-TH')} บาท` });
    return entry;
  }, [recordActivity]);
  // แจ้งเตือนงานให้คนที่ต้องทำอะไรต่อ — ไม่แจ้งตัวผู้กระทำเอง · กดในกระดิ่งแล้วเปิดงานนั้น (Header.js)
  const notifyTaskPerson = useCallback((employeeId, title, task) => {
    if (!employeeId || String(employeeId) === String(stateRef.current.actorId)) return;
    addNotification({
      employeeId: String(employeeId), title,
      message: `“${task.title}” · โดย ${employeeName(stateRef.current.actorId)}`,
      time: new Date().toLocaleString('th-TH'), projectId: task.projectId, taskId: task.id,
    });
  }, [addNotification]);
  const markNotificationsRead = useCallback((employeeId) => {
    const recipientId = getLoginSession()?.employeeId;
    if (!recipientId || String(employeeId) !== String(recipientId)) return;
    const next = stateRef.current.notifications.map((item) => (
      String(item.employeeId) === String(employeeId) ? { ...item, unread: false } : item
    ));
    stateRef.current.notifications = next;
    setNotificationsState(next);
  }, []);

  const setProjects = useCallback((updater) => {
    const previous = stateRef.current.projects;
    const proposed = typeof updater === 'function' ? updater(previous) : updater;
    if (!Array.isArray(proposed)) return;
    const viewer = viewerOf(stateRef.current);
    // ชั้น mutation ต้องตรวจสิทธิ์เอง: guest / USER ห้ามแก้ไขข้อมูลโปรเจกต์ทุกรูปแบบ (รวม bulk)
    if (!viewer || viewer.isActive === false) return { error: 'ต้องเข้าสู่ระบบก่อนดำเนินการ' };
    const previousById = new Map(previous.map((project) => [projectKey(project.id), project]));
    const nextById = new Map(proposed.map((project) => [projectKey(project.id), project]));
        // ตรวจสิทธิ์ต่อโปรเจกต์ที่เพิ่ม/แก้ไข และบล็อกการลบที่ไม่มีสิทธิ์หรือผิดกฎ Policy B
    for (const project of proposed) {
      const old = previousById.get(projectKey(project.id));
      if (!old) {
        // สร้างโปรเจกต์: ทุกคนที่ login (กฎเดียวกับ POST /projects) — ผู้เยี่ยมชมถูกปฏิเสธข้างบนแล้ว
      } else if (JSON.stringify(old) !== JSON.stringify(project)) {
        const denied = denyProjectMutation(stateRef.current, old);
        if (denied) return denied;
      }
    }
    for (const project of previous) {
      if (!nextById.has(projectKey(project.id))) {
        // ลบโปรเจกต์: Project Owner ตัวจริงหรือ ADMIN (กฎเดียวกับ DELETE /projects/:id)
        if (!canDeleteProjectBy(viewer, project)) return { error: 'เฉพาะ Project Owner หรือผู้ดูแลระบบที่ลบโปรเจกต์ได้' };
        // Policy B: ยังมีงานหรือสิ่งที่ส่งมอบผูกอยู่ → ห้ามลบ (บังคับที่ชั้น mutation ไม่ใช่แค่ UI)
        const hasTasks = stateRef.current.tasks.some((task) => projectKey(task.projectId) === projectKey(project.id));
        const hasDeliverables = stateRef.current.deliverables.some((item) => projectKey(item.projectId) === projectKey(project.id));
        if (hasTasks || hasDeliverables) return { error: 'ไม่สามารถลบโปรเจกต์ได้ เนื่องจากยังมีงานหรือสิ่งที่ส่งมอบผูกอยู่ — กรุณาจัดการข้อมูลที่เกี่ยวข้องก่อนลบโปรเจกต์' };
      }
    }
    const next = proposed.map((project) => {
      const old = previousById.get(projectKey(project.id));
      if (old?.closure?.status === 'closed' && project.status !== 'done') return { ...project, status: 'done' };
      if (old && project.status === 'done' && old.status !== 'done' && old.closure?.status !== 'closed') {
        return { ...project, status: old.status };
      }
      return project;
    });
    stateRef.current.projects = next;
    setProjectsState(next);

    next.forEach((project) => {
      const old = previousById.get(projectKey(project.id));
      if (!old) {
        recordActivity({ projectId: project.id, type: 'project_created', description: `สร้างโปรเจกต์ “${project.name}”` });
      } else if (old.name !== project.name || old.description !== project.description || old.status !== project.status || old.dueDate !== project.dueDate || old.startDate !== project.startDate || old.category !== project.category || old.priority !== project.priority || String(old.managerId) !== String(project.managerId) || String(old.teamLeadId || '') !== String(project.teamLeadId || '') || JSON.stringify(old.teamMemberIds || []) !== JSON.stringify(project.teamMemberIds || []) || old.requiresDeliverables !== project.requiresDeliverables || old.deliverableDescription !== project.deliverableDescription || old.plannedBudget !== project.plannedBudget) {
        const statusChanged = old.status !== project.status;
        recordActivity({ projectId: project.id, type: statusChanged ? 'project_status_changed' : 'project_updated', description: statusChanged ? `เปลี่ยนสถานะโปรเจกต์ “${project.name}” เป็น ${project.status}` : `แก้ไขข้อมูลโปรเจกต์ “${project.name}”` });
      }
    });
    previous.forEach((project) => {
      if (!nextById.has(projectKey(project.id))) {
        recordActivity({ projectId: project.id, type: 'project_deleted', description: `ลบโปรเจกต์ “${project.name}”` });
        stateRef.current.deliverables = stateRef.current.deliverables.filter((item) => projectKey(item.projectId) !== projectKey(project.id));
        setDeliverablesState(stateRef.current.deliverables);
      }
    });
  }, [recordActivity]);

  const updateProject = useCallback((projectId, patch, event) => {
    const current = stateRef.current.projects.find((project) => projectKey(project.id) === projectKey(projectId));
    if (!current) return null;
    // ชั้น mutation ตรวจสิทธิ์ก่อนแก้ไข — guest / USER / MANAGEMENT นอกขอบเขตถูกปฏิเสธ
    const denied = denyProjectMutation(stateRef.current, current);
    if (denied) return denied;
    if (patch.managerId && !employeeExists(patch.managerId)) return null;
    if (patch.teamLeadId && !employeeExists(patch.teamLeadId)) return null;
    if (patch.teamMemberIds && patch.teamMemberIds.some((id) => !employeeExists(id))) return null;
    if (current.closure?.status === 'closed' && patch.status && patch.status !== 'done') return null;
    // ปิดโปรเจกต์ (status done) ได้ทางเดียวคือ Team Lead อนุมัติการปิด — ส่ง closure.status = closed มาพร้อมกัน
    if (patch.status === 'done' && current.closure?.status !== 'closed' && patch.closure?.status !== 'closed') return null;
    if (patch.closure) {
      // ขั้นตอนปิดโปรเจกต์: Owner ส่งขออนุมัติ (ตรวจสรุป + สิ่งส่งมอบในคราวเดียว) → Team Lead อนุมัติ = ปิดทันที / ส่งกลับพร้อมเหตุผล
      const action = event?.type;
      const actorIdNow = String(stateRef.current.actorId);
      const isOwner = actorIdNow === String(current.managerId);
      const isTeamLead = Boolean(current.teamLeadId) && actorIdNow === String(current.teamLeadId);
      const closure = patch.closure;
      const projectTasks = stateRef.current.tasks.filter((task) => projectKey(task.projectId) === projectKey(projectId));
      const projectDeliverables = stateRef.current.deliverables.filter((item) => projectKey(item.projectId) === projectKey(projectId));
      const tasksDone = projectTasks.length > 0 && projectTasks.every((task) => task.status === 'completed');
      const deliverablesRequired = Boolean(current.requiresDeliverables || projectDeliverables.length);
      const deliverablesDone = !deliverablesRequired || (projectDeliverables.length > 0 && projectDeliverables.every((item) => item.status === 'completed'));
      if (closure.status === 'pending_approval' && (
        action !== 'project_closure_submitted' || !isOwner || !tasksDone || !deliverablesDone
        || !employeeExists(current.teamLeadId)
      )) return null;
      if (closure.status === 'returned' && (action !== 'project_closure_returned' || !isTeamLead || current.closure?.status !== 'pending_approval' || !String(event?.reason || '').trim())) return null;
      if (closure.status === 'closed' && (action !== 'project_closure_approved' || !isTeamLead || current.closure?.status !== 'pending_approval' || !tasksDone || !deliverablesDone || patch.status !== 'done')) return null;
      if (!['pending_approval', 'returned', 'closed'].includes(closure.status)) return null;
    }
    const next = stateRef.current.projects.map((project) => (
      projectKey(project.id) === projectKey(projectId) ? { ...project, ...patch } : project
    ));
    stateRef.current.projects = next;
    setProjectsState(next);
    if (event) recordActivity({ projectId, ...event });
    // ไม่ reset การขอปิดเมื่อแก้ข้อมูลโปรเจกต์ (ชื่อ / ทีม / วันที่) — reset เฉพาะเมื่องานหรือสิ่งส่งมอบเปลี่ยน
    // (updateTasksAndSyncProjects / create-update-deleteDeliverable เรียก resetClosureReview เอง)
    return next.find((project) => projectKey(project.id) === projectKey(projectId));
  }, [recordActivity]);

  const updateTasksAndSyncProjects = useCallback((mutateTasks, projectIds, options = {}) => {
    const previousTasks = stateRef.current.tasks;
    const previousProjectList = stateRef.current.projects;
    const next = applyTaskSync({ tasks: previousTasks, projects: stateRef.current.projects }, mutateTasks, projectIds);
    stateRef.current.tasks = next.tasks;
    stateRef.current.projects = next.projects;
    setTasksState(next.tasks);
    setProjectsState(next.projects);
    // สถานะโปรเจกต์เปลี่ยนเองตามงาน (syncProjectsWithTasks) → บันทึกไว้เหมือน backend · ไม่ส่ง PATCH เพราะ server คำนวณเอง
    const previousProjects = new Map(previousProjectList.map((project) => [projectKey(project.id), project]));
    next.projects.forEach((project) => {
      const before = previousProjects.get(projectKey(project.id));
      if (before && before.status !== project.status) {
        recordActivity({ projectId: project.id, type: 'project_status_changed', description: `สถานะโปรเจกต์ “${project.name}” เปลี่ยนเป็น${statusLabel(project.status)}อัตโนมัติ (ตามงาน)` });
      }
    });
    (projectIds || []).forEach(resetClosureReview);
    if (options.recordEvents !== false) {
      const projectById = new Map(next.projects.map((project) => [projectKey(project.id), project]));
      taskEvents(previousTasks, next.tasks, projectById, stateRef.current.actorId, () => makeId('activity'))
        .forEach(recordActivity);
    }
    return next.tasks;
  }, [makeId, recordActivity, resetClosureReview]);

  const createTask = useCallback((values) => {
    const project = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(values.projectId));
    if (!project) return null;
    if (!String(values.title || '').trim() || !employeeExists(values.assigneeId) || !employeeExists(values.reviewerId) || !isValidDate(values.dueDate)) return null;
    // ผู้ตรวจ = ผู้รับผิดชอบได้ (ตรวจเอง) — งานแบบนี้จบด้วย "ทำเสร็จ" ไม่ผ่านรอตรวจ
    if ((values.status || 'not_started') !== 'not_started') return null;
    if (values.size && !taskSizes.has(values.size)) return null;
    const projectMembers = new Set([...(project.teamMemberIds || []).map(String), String(project.managerId || ''), String(project.teamLeadId || '')]);
    if (!projectMembers.has(String(stateRef.current.actorId)) && !managesProject(stateRef.current, project)) return null;
    if (!projectMembers.has(String(values.assigneeId))) return null;
    if (!projectMembers.has(String(values.reviewerId))) return null;
    if ((values.collaborators || []).some((id) => !employeeExists(id) || !projectMembers.has(String(id)) || String(id) === String(values.assigneeId))) return null;
    if (new Set((values.collaborators || []).map(String)).size !== (values.collaborators || []).length) return null;
    if ((values.startDate && !isValidDate(values.startDate)) || (values.startDate && values.dueDate < values.startDate)) return null;
    const checklist = Array.isArray(values.checklist) ? values.checklist : [];
    const groupedChecklist = resolveChecklistGroups(values.checklistGroups, checklist);
    if (!groupedChecklist || checklist.some((item) => !String(item.title || '').trim() || !employeeExists(item.createdBy) || !employeeExists(item.ownerId || item.createdBy))) return null;
    // เจ้าของรายการต้องเป็นสมาชิก (หรือผู้กระทำเอง) — กฎเดียวกับ backend checklistDiff / taskRules.create
    if (checklist.some((item) => !checklistOwnerAllowed(item.ownerId || item.createdBy, projectMembers, stateRef.current.actorId))) return null;
    if ((values.labelIds || []).some((id) => !stateRef.current.labels.some((label) => String(label.id) === String(id)))) return null;
    const task = {
      ...values,
      id: values.id || `task-local-${++sequenceRef.current}`,
      projectName: project.name,
      status: values.status || 'not_started',
      progress: Number.isFinite(values.progress) ? values.progress : 0,
      collaborators: [...new Set((values.collaborators || []).map(String).filter((id) => String(id) !== String(values.assigneeId)))],
      ...groupedChecklist, assignmentHistory: [], reviewHistory: [],
      // ประวัติสถานะ (ระบบบันทึกเอง) → statusDurations() ใน utils/executiveMetrics.js
      statusHistory: [{ status: values.status || 'not_started', at: now(), by: String(stateRef.current.actorId) }],
      createdBy: stateRef.current.actorId, createdAt: now(),
    };
    updateTasksAndSyncProjects((tasks) => [task, ...tasks], [task.projectId], { recordEvents: false });
    recordActivity({ projectId: task.projectId, taskId: task.id, type: 'task_created', description: `สร้างงาน “${task.title}”` });
    notifyTaskPerson(task.assigneeId, 'คุณได้รับมอบหมายงานใหม่', task);
    // โปรเจกต์ปิดแล้วแต่มีงานใหม่ (อัปเดต / แก้ไขหลังส่งมอบ) → เปิดใหม่เป็นกำลังดำเนินการ — กฎเดียวกับ POST /projects/:id/tasks
    // แก้ stateRef ตรง ๆ เพราะ setProjects บังคับโปรเจกต์ที่ปิดแล้วให้เป็น done เสมอ
    if (project.status === 'done') {
      const closure = reopenClosure(project.closure, { actorId: String(stateRef.current.actorId), now: now() });
      const nextProjects = stateRef.current.projects.map((item) => (
        projectKey(item.id) === projectKey(project.id) ? { ...item, status: 'in_progress', closure } : item
      ));
      stateRef.current.projects = nextProjects;
      setProjectsState(nextProjects);
      recordActivity({ projectId: project.id, taskId: task.id, type: 'project_reopened', description: `เปิดโปรเจกต์ “${project.name}” ใหม่ (กลับเป็นกำลังดำเนินการ) เพราะเพิ่มงาน “${task.title}”` });
      [...new Set([project.managerId, project.teamLeadId].filter(Boolean).map(String))]
        .forEach((id) => notifyTaskPerson(id, 'โปรเจกต์ถูกเปิดใหม่', task));
    }
    return task;
  }, [notifyTaskPerson, recordActivity, updateTasksAndSyncProjects]);

  const updateTask = useCallback((taskId, updater, event) => {
    const current = stateRef.current.tasks.find((task) => String(task.id) === String(taskId));
    if (!current) return null;
    const patch = typeof updater === 'function' ? updater(current) : updater;
    if (!patch || typeof patch !== 'object') return null;
    const eventType = String(event?.type || '');
    // งานรอตรวจถูกล็อก — แก้ได้เฉพาะการอนุมัติ / ส่งกลับ / ถอน (รวมแบบที่ Owner / Team Lead ทำแทนผู้ตรวจ — เดิมลืมใส่ ลากอนุมัติบนบอร์ดจึงพัง)
    if (current.status === 'pending_review' && !['task_review_approved', 'task_review_approved_by_project_lead', 'task_changes_requested', 'task_review_withdrawn'].includes(eventType)) return null;
    const nextTask = { ...current, ...patch };
    const changesGroups = Object.prototype.hasOwnProperty.call(patch, 'checklistGroups');
    if (changesGroups || Object.prototype.hasOwnProperty.call(patch, 'checklist')) {
      if (changesGroups && !Array.isArray(patch.checklistGroups)) return null;
      const groupedChecklist = resolveChecklistGroups(
        nextTask.checklistGroups, Array.isArray(nextTask.checklist) ? nextTask.checklist : [], current,
      );
      if (!groupedChecklist) return null;
      Object.assign(nextTask, groupedChecklist);
    }

    let checklistStatusEvent = null;
    if (!Object.prototype.hasOwnProperty.call(patch, 'status')) {
      const currentProgress = checklistProgressPercent(current.checklist);
      const nextProgress = checklistProgressPercent(nextTask.checklist);
      if (current.status === 'not_started' && currentProgress === 0 && nextProgress > 0) {
        nextTask.status = 'in_progress';
        checklistStatusEvent = {
          type: 'task_started_from_checklist',
          description: `เปลี่ยนสถานะงาน “${nextTask.title}” เป็นกำลังทำโดยอัตโนมัติตามเช็กลิสต์`,
        };
      } else if (current.status === 'in_progress' && currentProgress > 0 && nextProgress === 0) {
        nextTask.status = 'not_started';
        checklistStatusEvent = {
          type: 'task_reopened_from_checklist',
          description: `เปลี่ยนสถานะงาน “${nextTask.title}” เป็นยังไม่เริ่มโดยอัตโนมัติตามเช็กลิสต์`,
        };
      }
    }
    const assignmentChanged = String(current.assigneeId) !== String(nextTask.assigneeId);
    if (assignmentChanged) {
      nextTask.collaborators = (nextTask.collaborators || []).filter((id) => String(id) !== String(nextTask.assigneeId));
      // งานตรวจเอง: เปลี่ยนผู้รับผิดชอบ → ผู้ตรวจย้ายตามคนใหม่ (ยังเป็นงานตรวจเอง)
      if (String(current.reviewerId) === String(current.assigneeId) && !Object.prototype.hasOwnProperty.call(patch, 'reviewerId')) nextTask.reviewerId = nextTask.assigneeId;
    }
    const project = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(current.projectId));
    if (!project || !String(nextTask.title || '').trim() || !employeeExists(nextTask.assigneeId) || !employeeExists(nextTask.reviewerId) || !isValidDate(nextTask.dueDate)) return null;
    if (nextTask.size && !taskSizes.has(nextTask.size)) return null;
    if (!taskStatuses.has(nextTask.status) || (nextTask.startDate && !isValidDate(nextTask.startDate)) || (nextTask.startDate && nextTask.dueDate < nextTask.startDate)) return null;
    const projectMembers = new Set([...(project.teamMemberIds || []).map(String), String(project.managerId || ''), String(project.teamLeadId || '')]);
    if (!projectMembers.has(String(nextTask.assigneeId))) return null;
    if (String(current.reviewerId) !== String(nextTask.reviewerId)
      && !projectMembers.has(String(nextTask.reviewerId))) return null;
    if ((nextTask.collaborators || []).some((id) => !employeeExists(id) || !projectMembers.has(String(id)) || String(id) === String(nextTask.assigneeId))) return null;
    if (new Set((nextTask.collaborators || []).map(String)).size !== (nextTask.collaborators || []).length) return null;
    // งานเสร็จแล้วย้อนไม่ได้ — ยกเว้น "เปิดงานใหม่" (เช็คสิทธิ์ O / L + เหตุผลในบล็อกเปลี่ยนสถานะข้างล่าง)
    if (current.status === 'completed' && nextTask.status !== 'completed'
      && !(eventType === 'task_reopened_after_completion' && nextTask.status === 'in_progress')) return null;
    const previousChecklist = new Map((current.checklist || []).map((item) => [String(item.id), item]));
    const nextChecklist = Array.isArray(nextTask.checklist) ? nextTask.checklist : [];
    const isOwner = String(stateRef.current.actorId) === String(project.managerId) || ownsByScope(stateRef.current, project);
    if (changesGroups && (!isOwner || current.status === 'completed')) return null;
    if (nextChecklist.some((item) => !String(item.title || '').trim() || !employeeExists(item.createdBy) || !employeeExists(item.ownerId || item.createdBy))) return null;
    for (const previousItem of current.checklist || []) {
      const nextItem = nextChecklist.find((item) => String(item.id) === String(previousItem.id));
      if ((!nextItem || JSON.stringify(nextItem) !== JSON.stringify(previousItem))
        && !isOwner && String(previousItem.ownerId || previousItem.createdBy) !== String(stateRef.current.actorId)) return null;
    }
    for (const item of nextChecklist) {
      if (!previousChecklist.has(String(item.id)) && String(item.createdBy) !== String(stateRef.current.actorId)) return null;
      const previousOwner = previousChecklist.get(String(item.id))?.ownerId;
      if (String(item.ownerId || '') !== String(previousOwner || '') && !checklistOwnerAllowed(item.ownerId || item.createdBy, projectMembers, stateRef.current.actorId)) return null;
    }
    if ((nextTask.labelIds || []).some((id) => !stateRef.current.labels.some((label) => String(label.id) === String(id)))) return null;
    if ((nextTask.attachments || []).some((item) => !validAttachment(item))) return null;
    const actor = String(stateRef.current.actorId);
    const isProjectOwner = actor === String(project.managerId) || ownsByScope(stateRef.current, project);
    const isTeamLeader = actor === String(project.teamLeadId);
    const isProjectParticipant = projectMembers.has(actor) || isProjectOwner || actor === String(current.assigneeId)
      || actor === String(current.reviewerId) || (current.collaborators || []).some((id) => String(id) === actor);
    const checklistEvent = eventType.startsWith('checklist_');
    if (checklistEvent && (!isProjectParticipant || Object.keys(patch).some((key) => key !== 'checklist' && key !== 'checklistGroups'))) return null;
    if (eventType === 'workspace_task_details_updated'
      && (['pending_review', 'completed'].includes(current.status)
        || (!isProjectOwner && !isTeamLeader && actor !== String(current.assigneeId)))) return null;
    if (eventType === 'task_updated' && !isProjectOwner && !isTeamLeader
      && actor !== String(current.assigneeId)
      && !(current.collaborators || []).some((id) => String(id) === actor)) return null;
    if (assignmentChanged && ((!isProjectOwner && !isTeamLeader) || !String(event?.reason || '').trim())) return null;
    if (current.status !== nextTask.status) {
      const historyEntry = (nextTask.reviewHistory || []).slice(-1)[0];
      if (current.status === 'not_started' && nextTask.status === 'in_progress'
        && ((eventType === 'task_started'
          && (actor === String(current.assigneeId) || (current.collaborators || []).some((id) => String(id) === actor)))
          || (eventType === 'task_started_by_project_lead' && (isProjectOwner || isTeamLeader)))) {
        // Contributors and project leads can start work from the board.
      } else if (current.status === 'in_progress' && nextTask.status === 'not_started' && eventType === 'task_reopened'
        && (actor === String(current.assigneeId) || isProjectOwner || isTeamLeader)) {
        // The assignee or project lead can return active work to the backlog.
      } else if (current.status === 'in_progress' && nextTask.status === 'pending_review'
        && employeeExists(nextTask.reviewerId) && historyEntry?.action === 'submitted'
        && String(historyEntry.actorId) === actor && String(historyEntry.reviewerId) === String(nextTask.reviewerId)
        && Boolean(historyEntry.timestamp)
        && ((eventType === 'task_review_submitted'
          && (actor === String(current.assigneeId) || (current.collaborators || []).some((id) => String(id) === actor)))
          || (eventType === 'task_review_submitted_by_project_lead' && (isProjectOwner || isTeamLeader)))) {
        // Submission requires a valid reviewer and an authorized actor.
      } else if (current.status === 'in_progress' && nextTask.status === 'completed'
        && eventType === 'task_completed_self_review'
        && String(current.reviewerId) === String(current.assigneeId)
        && (actor === String(current.assigneeId) || isProjectOwner || isTeamLeader)
        && historyEntry?.action === 'approved' && String(historyEntry.actorId) === actor && Boolean(historyEntry.timestamp)) {
        // งานตรวจเอง: ผู้รับผิดชอบ (หรือ O / L) กด "ทำเสร็จ" จบได้เลย ไม่ผ่านรอตรวจ
      } else if (current.status === 'pending_review' && nextTask.status === 'completed'
        && ((eventType === 'task_review_approved' && actor === String(current.reviewerId))
          || (eventType === 'task_review_approved_by_project_lead' && (isProjectOwner || isTeamLeader)))
        && historyEntry?.action === 'approved'
        && String(historyEntry.actorId) === actor && String(historyEntry.reviewerId) === String(current.reviewerId)
        && Boolean(historyEntry.timestamp)) {
        // The designated reviewer or project lead approves.
      } else if (current.status === 'pending_review' && nextTask.status === 'in_progress'
        && ['task_changes_requested', 'task_review_withdrawn'].includes(eventType)
        && (eventType === 'task_changes_requested' ? actor === String(current.reviewerId)
          : actor === String(current.reviewSubmittedBy) || isProjectOwner || isTeamLeader)
        && String(event?.reason || '').trim()
        && historyEntry?.action === (eventType === 'task_changes_requested' ? 'changes_requested' : 'withdrawn')
        && String(historyEntry.actorId) === actor && String(historyEntry.reviewerId) === String(current.reviewerId)
        && String(historyEntry.reason || '').trim() && Boolean(historyEntry.timestamp)) {
        // Return or withdrawal requires an authorized actor and a reason.
      } else if (current.status === 'completed' && nextTask.status === 'in_progress'
        && eventType === 'task_reopened_after_completion' && (isProjectOwner || isTeamLeader)
        && String(event?.reason || '').trim() && !['done', 'cancelled'].includes(project.status)) {
        // เปิดงานที่เสร็จแล้วใหม่ (กดเสร็จผิด / งานยังไม่ครบ) — กฎเดียวกับ backend taskRules 'reopen-completed'
      } else if (checklistStatusEvent) {
        // An authorized checklist change may move only between the two work states.
      } else return null;
    }
    if (assignmentChanged) {
      const reason = String(event?.reason || '').trim();
      if (!reason) return null;
      const history = [...(current.assignmentHistory || [])];
      const alreadyRecorded = history.some((item) => String(item.previousAssigneeId) === String(current.assigneeId)
        && String(item.newAssigneeId) === String(nextTask.assigneeId) && String(item.actorId) === String(stateRef.current.actorId)
        && (!event?.timestamp || item.timestamp === event.timestamp));
      if (!alreadyRecorded) history.push({ previousAssigneeId: current.assigneeId, newAssigneeId: nextTask.assigneeId, actorId: stateRef.current.actorId, reason, timestamp: now() });
      nextTask.assignmentHistory = history;
      const taskLabel = nextTask.title;
      [current.assigneeId, nextTask.assigneeId].forEach((employeeId) => addNotification({
        employeeId: String(employeeId),
        title: 'มีการเปลี่ยนผู้รับผิดชอบงาน',
        message: `งาน “${taskLabel}” มีการเปลี่ยนผู้รับผิดชอบโดย ${employeeName(stateRef.current.actorId)}`,
        time: new Date().toLocaleString('th-TH'),
        projectId: current.projectId,
        taskId: current.id,
      }));
    }
    // จับเวลาแต่ละสถานะอัตโนมัติ — ทุกทางที่เปลี่ยนสถานะผ่าน updateTask (ปุ่ม, ลากบอร์ด, ติ๊กเช็กลิสต์) จึงบันทึกครบ
    if (current.status !== nextTask.status) {
      nextTask.statusHistory = [...(current.statusHistory || []), { status: nextTask.status, at: now(), by: actor }];
    }
    updateTasksAndSyncProjects((tasks) => tasks.map((task) => String(task.id) === String(taskId) ? nextTask : task), [current.projectId], { recordEvents: false });
    if (event) recordActivity({ projectId: current.projectId, taskId: current.id, ...event });
    if (checklistStatusEvent) recordActivity({ projectId: current.projectId, taskId: current.id, ...checklistStatusEvent });
    // แจ้งคนที่ต้องทำต่อ — ไม่ต้องคอยเข้ามาเช็กเอง
    if (current.status === 'in_progress' && nextTask.status === 'pending_review') notifyTaskPerson(nextTask.reviewerId, 'มีงานรอคุณตรวจ', nextTask);
    if (current.status === 'pending_review' && nextTask.status === 'completed') notifyTaskPerson(nextTask.assigneeId, 'งานของคุณผ่านการตรวจแล้ว', nextTask);
    if (current.status === 'pending_review' && nextTask.status === 'in_progress' && eventType === 'task_changes_requested') notifyTaskPerson(nextTask.assigneeId, 'งานของคุณถูกส่งกลับให้แก้ไข', nextTask);
    if (eventType === 'task_reopened_after_completion' && String(nextTask.assigneeId) !== actor) notifyTaskPerson(nextTask.assigneeId, 'งานของคุณถูกเปิดใหม่', nextTask);
    const oldCollaborators = new Set((current.collaborators || []).map(String));
    const nextCollaborators = new Set((nextTask.collaborators || []).map(String));
    nextCollaborators.forEach((id) => {
      if (!oldCollaborators.has(id)) recordActivity({ projectId: current.projectId, taskId: current.id, type: 'task_collaborator_added', description: `เพิ่ม ${employeeName(id)} เป็นผู้ร่วมงานใน “${nextTask.title}”` });
    });
    oldCollaborators.forEach((id) => {
      if (!nextCollaborators.has(id)) recordActivity({ projectId: current.projectId, taskId: current.id, type: 'task_collaborator_removed', description: `นำ ${employeeName(id)} ออกจากผู้ร่วมงานใน “${nextTask.title}”` });
    });
    if (String(current.reviewerId || '') !== String(nextTask.reviewerId || '')) {
      recordActivity({ projectId: current.projectId, taskId: current.id, type: 'task_reviewer_changed', description: `เปลี่ยนผู้ตรวจงานของ “${nextTask.title}” เป็น ${employeeName(nextTask.reviewerId)}` });
    }
    return nextTask;
  }, [addNotification, notifyTaskPerson, recordActivity, updateTasksAndSyncProjects]);

  const deleteTask = useCallback((taskId, event) => {
    const task = stateRef.current.tasks.find((item) => String(item.id) === String(taskId));
    if (!task) return false;
    if (task.status === 'pending_review') return false;
    const project = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(task.projectId));
    if (!project) return false;
    const actor = String(stateRef.current.actorId);
    if (!managesProject(stateRef.current, project) && actor !== String(task.createdBy)) return false;
    updateTasksAndSyncProjects((tasks) => tasks.filter((item) => String(item.id) !== String(taskId)), [task.projectId], { recordEvents: false });
    recordActivity({ projectId: task.projectId, taskId: task.id, type: 'task_deleted', description: `ลบงาน “${task.title}”`, ...event });
    return true;
  }, [recordActivity, updateTasksAndSyncProjects]);

  const createDeliverable = useCallback((values) => {
    const project = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(values.projectId));
    const linkedTask = values.relatedTaskId && stateRef.current.tasks.find((task) => String(task.id) === String(values.relatedTaskId));
    if (!project || !String(values.title || '').trim() || (values.responsibleId && !employeeExists(values.responsibleId))
      || (values.relatedTaskId && (!linkedTask || projectKey(linkedTask.projectId) !== projectKey(values.projectId)))
      || (values.dueDate && !isValidDate(values.dueDate))
      || !deliverableStatuses.has(values.status || 'pending')
      || (values.attachments || []).some((item) => !validAttachment(item))) return null;
    // ชั้น mutation: ผู้เยี่ยมชม / คนนอกโปรเจกต์ห้ามสร้างสิ่งที่ส่งมอบ
    const denied = denyDeliverableMutation(stateRef.current, project);
    if (denied) return denied;
    const deliverable = { ...values, id: `deliverable-${++sequenceRef.current}`, status: values.status || 'pending', createdAt: now() };
    stateRef.current.deliverables = [deliverable, ...stateRef.current.deliverables];
    setDeliverablesState(stateRef.current.deliverables);
    recordActivity({ projectId: deliverable.projectId, deliverableId: deliverable.id, type: 'deliverable_created', description: `เพิ่มสิ่งที่ส่งมอบ “${deliverable.title}”` });
    resetClosureReview(deliverable.projectId);
    return deliverable;
  }, [recordActivity, resetClosureReview]);

  const updateDeliverable = useCallback((deliverableId, patch, event) => {
    const current = stateRef.current.deliverables.find((item) => String(item.id) === String(deliverableId));
    if (!current) return null;
    const currentProject = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(current.projectId));
    // ชั้น mutation: ต้องมีโปรเจกต์แม่ที่ระบุได้ และต้องมีสิทธิ์ — ถ้าไม่พบโปรเจกต์ → ปฏิเสธ (fail safe)
    if (!currentProject) return { error: 'ไม่พบโปรเจกต์ของสิ่งที่ส่งมอบนี้' };
    const denied = denyDeliverableMutation(stateRef.current, currentProject);
    if (denied) return denied;
    const nextStatus = patch.status || current.status;
    const responsibleId = Object.prototype.hasOwnProperty.call(patch, 'responsibleId') ? patch.responsibleId : current.responsibleId;
    const relatedTaskId = Object.prototype.hasOwnProperty.call(patch, 'relatedTaskId') ? patch.relatedTaskId : current.relatedTaskId;
    const dueDate = Object.prototype.hasOwnProperty.call(patch, 'dueDate') ? patch.dueDate : current.dueDate;
    const linkedTask = relatedTaskId && stateRef.current.tasks.find((task) => String(task.id) === String(relatedTaskId));
    if (!deliverableStatuses.has(nextStatus) || (responsibleId && !employeeExists(responsibleId))
      || (relatedTaskId && (!linkedTask || projectKey(linkedTask.projectId) !== projectKey(current.projectId)))
      || (dueDate && !isValidDate(dueDate))
      || (patch.attachments && patch.attachments.some((item) => !validAttachment(item)))) return null;
    const next = stateRef.current.deliverables.map((item) => String(item.id) === String(deliverableId) ? { ...item, ...patch, source: 'workspace' } : item);
    stateRef.current.deliverables = next;
    setDeliverablesState(next);
    recordActivity({ projectId: current.projectId, deliverableId: current.id, ...(event || {
      type: 'deliverable_updated', description: `แก้ไขสิ่งที่ส่งมอบ “${next.find((item) => String(item.id) === String(deliverableId)).title}”`,
    }) });
    resetClosureReview(current.projectId);
    return next.find((item) => String(item.id) === String(deliverableId));
  }, [recordActivity, resetClosureReview]);

  const deleteDeliverable = useCallback((deliverableId) => {
    const current = stateRef.current.deliverables.find((item) => String(item.id) === String(deliverableId));
    if (!current) return false;
    const currentProject = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(current.projectId));
    // ชั้น mutation: ต้องมีโปรเจกต์แม่ที่ระบุได้ และต้องมีสิทธิ์ — ถ้าไม่พบโปรเจกต์ → ปฏิเสธ (fail safe)
    if (!currentProject) return { error: 'ไม่พบโปรเจกต์ของสิ่งที่ส่งมอบนี้' };
    const denied = denyDeliverableMutation(stateRef.current, currentProject);
    if (denied) return denied;
    const next = stateRef.current.deliverables.filter((item) => String(item.id) !== String(deliverableId));
    stateRef.current.deliverables = next;
    setDeliverablesState(next);
    recordActivity({ projectId: current.projectId, deliverableId: current.id, type: 'deliverable_deleted', description: `ลบสิ่งที่ส่งมอบ “${current.title}”` });
    resetClosureReview(current.projectId);
    return true;
  }, [recordActivity, resetClosureReview]);

  // เหตุผลไม่บังคับแล้ว (UX-06) — ส่งมาก็บันทึกไว้ใน activity
  const addProjectMember = useCallback((projectId, employeeId, reason = '') => {
    const project = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(projectId));
    if (!project || !employeeExists(employeeId)) return null;
    if (!managesProject(stateRef.current, project)) return null;
    const members = [...new Set((project.teamMemberIds || []).map(String))];
    if (members.includes(String(employeeId)) || String(project.managerId) === String(employeeId) || String(project.teamLeadId) === String(employeeId)) return null;
    return updateProject(projectId, { teamMemberIds: [...members, String(employeeId)] }, {
      type: 'member_added', description: `เพิ่ม ${employeeName(employeeId)} เป็นสมาชิกโปรเจกต์`, ...(String(reason || '').trim() ? { reason: String(reason).trim() } : {}),
    });
  }, [updateProject]);

  const assignTeamLeader = useCallback((projectId, employeeId, reason) => {
    const project = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(projectId));
    if (!project || (employeeId && !employeeExists(employeeId)) || !String(reason || '').trim()) return null;
    if (!managesProject(stateRef.current, project)) return null;
    const members = new Set((project.teamMemberIds || []).map(String));
    if (employeeId) members.add(String(employeeId));
    return updateProject(projectId, { teamLeadId: employeeId || null, teamMemberIds: [...members] }, {
      type: 'team_lead_changed', description: employeeId ? `กำหนด Team Leader เป็น ${employeeName(employeeId)}` : 'นำการกำหนด Team Leader ออก', reason: String(reason).trim(),
    });
  }, [updateProject]);

  const removeProjectMember = useCallback((projectId, employeeId, replacementId, reason) => {
    const project = stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(projectId));
    if (!project || !String(reason || '').trim() || !employeeExists(employeeId)) return { error: 'ตรวจสอบข้อมูลสมาชิกและระบุเหตุผลก่อนดำเนินการ' };
    if (!managesProject(stateRef.current, project)) return { error: 'คุณไม่มีสิทธิ์จัดการสมาชิกโปรเจกต์นี้' };
    if ([project.managerId, project.teamLeadId].some((id) => String(id) === String(employeeId))) return { error: 'ต้องเปลี่ยน Project Owner หรือ Team Leader ก่อนนำบุคคลนี้ออก' };
    const memberIds = new Set((project.teamMemberIds || []).map(String));
    if (!memberIds.has(String(employeeId))) return { error: 'ไม่พบสมาชิกในโปรเจกต์นี้' };
    const projectTasks = stateRef.current.tasks.filter((task) => projectKey(task.projectId) === projectKey(projectId));
    const pendingReferences = projectTasks.filter((task) => task.status === 'pending_review'
      && (String(task.assigneeId) === String(employeeId) || String(task.reviewerId) === String(employeeId) || (task.collaborators || []).some((id) => String(id) === String(employeeId))));
    if (pendingReferences.length) return { error: 'สมาชิกมีงานที่กำลังรอตรวจ ต้องจัดการงานตรวจให้เสร็จก่อนนำออก' };
    const outstanding = projectTasks.filter((task) => String(task.assigneeId) === String(employeeId) && task.status !== 'completed');
    const remainingMembers = [...memberIds].filter((id) => id !== String(employeeId));
    const eligibleReplacement = remainingMembers.includes(String(replacementId)) || [project.managerId, project.teamLeadId].some((id) => String(id) === String(replacementId));
    if (outstanding.length && (!eligibleReplacement || String(replacementId) === String(employeeId))) return { error: 'เลือกสมาชิกโปรเจกต์คนอื่นเพื่อรับงานค้างก่อนนำสมาชิกออก' };
    if (outstanding.length && (!employeeExists(replacementId) || outstanding.some((task) => String(task.reviewerId) === String(replacementId) && String(task.reviewerId) !== String(task.assigneeId)))) {
      return { error: 'ผู้รับผิดชอบแทนต้องเป็นพนักงานที่มีอยู่และไม่ใช่ผู้ตรวจของงานที่โอน' };
    }
    if (projectTasks.some((task) => task.status !== 'completed' && String(task.reviewerId) === String(employeeId) && String(task.assigneeId) !== String(employeeId))) return { error: 'สมาชิกเป็นผู้ตรวจของงานหนึ่งรายการขึ้นไป กรุณาเปลี่ยนผู้ตรวจแต่ละงานก่อนนำออก' };
    const oldTasks = stateRef.current.tasks;
    const nextTasks = oldTasks.map((task) => {
      if (projectKey(task.projectId) !== projectKey(projectId) || task.status === 'completed') return task;
      const patch = {};
      if (String(task.assigneeId) === String(employeeId) && task.status !== 'completed') {
        patch.assigneeId = String(replacementId);
        if (String(task.reviewerId) === String(employeeId)) patch.reviewerId = String(replacementId); // งานตรวจเอง → คนรับแทนตรวจเอง
        patch.collaborators = (task.collaborators || []).filter((id) => (
          String(id) !== String(employeeId) && String(id) !== String(replacementId)
        ));
        patch.assignmentHistory = [...(task.assignmentHistory || []), { previousAssigneeId: task.assigneeId, newAssigneeId: String(replacementId), actorId: stateRef.current.actorId, reason: String(reason).trim(), timestamp: now() }];
      }
      if ((task.collaborators || []).some((id) => String(id) === String(employeeId))) {
        patch.collaborators = task.collaborators.filter((id) => String(id) !== String(employeeId));
      }
      return Object.keys(patch).length ? { ...task, ...patch } : task;
    });
    stateRef.current.tasks = nextTasks;
    setTasksState(nextTasks);
    const touchedProjectIds = new Set(projectTasks.map((task) => task.projectId));
    const nextProjects = applyTaskSync({ tasks: oldTasks, projects: stateRef.current.projects }, () => nextTasks, [...touchedProjectIds]).projects;
    stateRef.current.projects = nextProjects;
    setProjectsState(nextProjects);
    const nextMemberIds = [...memberIds].filter((id) => id !== String(employeeId));
    updateProject(projectId, { teamMemberIds: nextMemberIds }, {
      type: 'member_removed', description: `นำ ${employeeName(employeeId)} ออกจากสมาชิกโปรเจกต์`, reason: String(reason).trim(),
    });
    projectTasks.filter((task) => String(task.assigneeId) === String(employeeId) && task.status !== 'completed').forEach((task) => recordActivity({
      projectId, taskId: task.id, type: 'task_assignee_changed', description: `เปลี่ยนผู้รับผิดชอบของ “${task.title}” จาก ${employeeName(employeeId)} เป็น ${employeeName(replacementId)}`, reason: String(reason).trim(),
    }));
    projectTasks.filter((task) => String(task.assigneeId) === String(employeeId) && task.status !== 'completed').forEach((task) => [employeeId, replacementId].forEach((recipientId) => addNotification({
      employeeId: String(recipientId), title: 'มีการเปลี่ยนผู้รับผิดชอบงาน',
      message: `งาน “${task.title}” มีการเปลี่ยนผู้รับผิดชอบโดย ${employeeName(stateRef.current.actorId)}`,
      time: new Date().toLocaleString('th-TH'), projectId, taskId: task.id,
    })));
    projectTasks.filter((task) => task.status !== 'completed' && (task.collaborators || []).some((id) => String(id) === String(employeeId))).forEach((task) => recordActivity({
      projectId, taskId: task.id, type: 'task_collaborator_removed', description: `นำ ${employeeName(employeeId)} ออกจากผู้ร่วมงานใน “${task.title}”`, reason: String(reason).trim(),
    }));
    return { project: stateRef.current.projects.find((item) => projectKey(item.id) === projectKey(projectId)) };
  }, [addNotification, recordActivity, updateProject]);

  // ── จัดการผู้ใช้ (ADMIN) — กฎตรงกับ backend/routes/users.js · mock ไม่เก็บรหัสผ่าน เก็บแค่เวลาที่ตั้ง ──
  // คืน { ok: true, user } หรือ { error: 'ข้อความไทย' }
  const validateUser = (values, currentId) => {
    const name = String(values.name ?? '').trim();
    if (!name) return 'ชื่อห้ามว่าง';
    if (!USER_ROLES.includes(values.role)) return 'เลือกสิทธิ์ผู้ใช้';
    const sectionIds = [...new Set((values.sectionIds || []).map(String))];
    if (!sectionIds.length) return 'เลือกสังกัดอย่างน้อย 1 Section';
    if (sectionIds.some((id) => !stateRef.current.sections.some((section) => section.id === id))) return 'ไม่พบ Section ที่เลือก';
    if (values.departmentId && !sectionIds.includes(String(values.departmentId))) return 'Section หลักต้องอยู่ในสังกัดที่เลือก';
    const selectedTeams = (values.teamIds || []).map((id) => stateRef.current.teams.find((team) => String(team.id) === String(id)));
    if (selectedTeams.some((team) => !team)) return 'ไม่พบทีมที่เลือก';
    if (selectedTeams.some((team) => !sectionIds.includes(String(team.sectionId)))) return 'Section ของทีมที่เลือกต้องอยู่ในสังกัดที่เลือก';
    if (values.role === 'MANAGEMENT') {
      const scope = values.scope || {};
      if (!(scope.divisionIds || []).length && !(scope.sectionIds || []).length) return 'Management ต้องเลือกขอบเขตที่เห็นอย่างน้อย 1 Division หรือ Section';
    }
    const rfid = String(values.rfid ?? '').trim();
    if (rfid && stateRef.current.employees.some((employee) => String(employee.id) !== String(currentId) && String(employee.rfid || '') === rfid)) return 'รหัสบัตรนี้ผูกกับบัญชีอื่นแล้ว';
    const email = String(values.email ?? '').trim();
    if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) return 'รูปแบบอีเมลไม่ถูกต้อง';
    return null;
  };
  const toAccount = (values, base = {}) => {
    const sectionIds = [...new Set((values.sectionIds || []).map(String))];
    const departmentId = String(values.departmentId || sectionIds[0]);
    return {
      ...base,
      name: String(values.name).trim(),
      position: String(values.position ?? '').trim(),
      email: String(values.email ?? '').trim(),
      role: values.role,
      sectionIds,
      departmentId,
      department: stateRef.current.sections.find((section) => section.id === departmentId)?.name || '',
      scope: values.role === 'MANAGEMENT'
        ? { divisionIds: [...new Set((values.scope?.divisionIds || []).map(String))], sectionIds: [...new Set((values.scope?.sectionIds || []).map(String))] }
        : { divisionIds: [], sectionIds: [] },
      rfid: String(values.rfid ?? '').trim() || null,
    };
  };
  const saveTeamsFor = (employeeId, teamIds) => {
    if (!Array.isArray(teamIds)) return;
    const wanted = new Set(teamIds.map(String));
    const next = stateRef.current.teams.map((team) => {
      const members = (team.memberEmployeeIds || []).map(String).filter((id) => id !== String(employeeId));
      return { ...team, memberEmployeeIds: wanted.has(String(team.id)) ? [...members, String(employeeId)] : members };
    });
    stateRef.current.teams = next;
    setTeamsState(next);
  };
  const isAdminActor = () => stateRef.current.employees.find((employee) => String(employee.id) === String(stateRef.current.actorId))?.role === 'ADMIN';
  const createUser = (values) => {
    if (!isAdminActor()) return { error: 'เฉพาะผู้ดูแลระบบเท่านั้น' };
    const existingIds = stateRef.current.employees.map((employee) => String(employee.id));
    const nextNumber = Math.max(0, ...existingIds.map((id) => Number(String(id).replace(/\D/g, '')) || 0)) + 1;
    const id = String(values.id || '').trim().toLowerCase() || `emp-${String(nextNumber).padStart(3, '0')}`;
    if (!/^emp-\d{3,}$/.test(id)) return { error: 'รหัสพนักงานต้องเป็นรูปแบบ emp-001' };
    if (existingIds.includes(id)) return { error: 'รหัสพนักงานนี้มีอยู่แล้ว' };
    if (String(values.password || '').length < MIN_PASSWORD) return { error: `รหัสผ่านต้องมีอย่างน้อย ${MIN_PASSWORD} ตัวอักษร` };
    const problem = validateUser(values, id);
    if (problem) return { error: problem };
    const user = toAccount(values, { id, isActive: true, passwordSetAt: now(), createdAt: now() });
    stateRef.current.employees = [...stateRef.current.employees, user];
    setCurrentEmployees(stateRef.current.employees);
    setEmployeesState(stateRef.current.employees);
    saveTeamsFor(id, values.teamIds || []);
    return { ok: true, user };
  };
  const updateUser = (userId, values) => {
    if (!isAdminActor()) return { error: 'เฉพาะผู้ดูแลระบบเท่านั้น' };
    const current = stateRef.current.employees.find((employee) => String(employee.id) === String(userId));
    if (!current) return { error: 'ไม่พบผู้ใช้' };
    const merged = { ...current, ...values };
    const problem = validateUser(merged, current.id);
    if (problem) return { error: problem };
    const isSelf = String(userId) === String(stateRef.current.actorId);
    if (isSelf && (merged.role !== 'ADMIN' || merged.isActive === false)) return { error: 'ลดสิทธิ์หรือปิดบัญชีของตัวเองไม่ได้' };
    if (values.password !== undefined && String(values.password).length < MIN_PASSWORD) return { error: `รหัสผ่านต้องมีอย่างน้อย ${MIN_PASSWORD} ตัวอักษร` };
    const user = {
      ...toAccount(merged, current),
      isActive: merged.isActive !== false,
      ...(values.password !== undefined ? { passwordSetAt: now() } : {}),
      updatedAt: now(),
    };
    delete user.password;
    stateRef.current.employees = stateRef.current.employees.map((employee) => (String(employee.id) === String(userId) ? user : employee));
    setCurrentEmployees(stateRef.current.employees);
    setEmployeesState(stateRef.current.employees);
    if (values.teamIds) saveTeamsFor(userId, values.teamIds);
    return { ok: true, user };
  };
  const createUserRef = useRef(createUser);
  const updateUserRef = useRef(updateUser);
  createUserRef.current = createUser;
  updateUserRef.current = updateUser;
  const stableCreateUser = useCallback((values) => createUserRef.current(values), []);
  const stableUpdateUser = useCallback((userId, values) => updateUserRef.current(userId, values), []);

  // ── โครงองค์กร (ADMIN · หน้า /admin/org) — kind = 'divisions' | 'sections' | 'teams' · คืน { ok, id } หรือ { error } ──
  // โหมด api: server ตัดสิน (backend/routes/org.js) แล้วคืนโครงทั้งก้อนมาแทนที่ · mock: กฎเดียวกันใน utils/orgRules.js
  const applyOrg = useCallback((next) => {
    Object.assign(stateRef.current, { divisions: next.divisions, sections: next.sections, teams: next.teams });
    setDivisionsState(next.divisions); setSectionsState(next.sections); setTeamsState(next.teams);
  }, []);
  const currentOrg = () => ({ divisions: stateRef.current.divisions, sections: stateRef.current.sections, teams: stateRef.current.teams });
  const saveOrgItem = useCallback(async (kind, values) => {
    if (isApiMode) {
      try {
        const result = values.id ? await api.patch(`/org/${kind}/${values.id}`, values) : await api.post(`/org/${kind}`, values);
        applyOrg(result);
        return { ok: true, id: result.id };
      } catch (err) { return { error: err.message }; }
    }
    if (!isAdminActor()) return { error: 'เฉพาะผู้ดูแลระบบเท่านั้น' };
    const problem = validateOrgItem(kind, values, currentOrg(), Boolean(values.id));
    if (problem) return { error: problem };
    const { org: next, id } = applyOrgSave(kind, values, currentOrg());
    applyOrg(next);
    return { ok: true, id };
  }, [applyOrg]); // eslint-disable-line react-hooks/exhaustive-deps -- อ่าน state ผ่าน stateRef
  const deleteOrgItem = useCallback(async (kind, id) => {
    if (isApiMode) {
      try {
        applyOrg(await api.del(`/org/${kind}/${id}`));
        return { ok: true };
      } catch (err) { return { error: err.message }; }
    }
    if (!isAdminActor()) return { error: 'เฉพาะผู้ดูแลระบบเท่านั้น' };
    const blocker = orgDeleteBlocker(kind, id, { org: currentOrg(), employees: stateRef.current.employees, projects: stateRef.current.projects });
    if (blocker) return { error: blocker };
    applyOrg({ ...currentOrg(), [kind]: currentOrg()[kind].filter((item) => String(item.id) !== String(id)) });
    return { ok: true };
  }, [applyOrg]); // eslint-disable-line react-hooks/exhaustive-deps -- อ่าน state ผ่าน stateRef

  const createLabel = useCallback((values) => {
    const name = String(values.name || '').trim();
    if (!name) return null;
    const label = { id: `label-${++sequenceRef.current}`, name, color: values.color || '#2F5BD0' };
    stateRef.current.labels = [...stateRef.current.labels, label];
    setLabelsState(stateRef.current.labels);
    return label;
  }, []);
  const updateLabel = useCallback((labelId, patch) => {
    const name = String(patch.name || '').trim();
    if (!name) return null;
    const next = stateRef.current.labels.map((label) => String(label.id) === String(labelId) ? { ...label, ...patch, name } : label);
    if (next.every((label, index) => label === stateRef.current.labels[index])) return null;
    stateRef.current.labels = next;
    setLabelsState(next);
    return next.find((label) => String(label.id) === String(labelId));
  }, []);
  const deleteLabel = useCallback((labelId) => {
    const next = stateRef.current.labels.filter((label) => String(label.id) !== String(labelId));
    if (next.length === stateRef.current.labels.length) return false;
    stateRef.current.labels = next;
    setLabelsState(next);
    const nextTasks = stateRef.current.tasks.map((task) => ({ ...task, labelIds: (task.labelIds || []).filter((id) => String(id) !== String(labelId)) }));
    stateRef.current.tasks = nextTasks;
    setTasksState(nextTasks);
    return true;
  }, []);

  // ── กรองการเห็นตามสิทธิ์ (utils/access.js) ก่อนส่งให้ทุกหน้า — หน้าใหม่ไม่ต้องกรองซ้ำ ──
  // state ดิบอยู่ใน stateRef ให้ validation ข้างบนใช้ · setProjects / setTasks รับ updater ที่ทำงานบนข้อมูลดิบ
  const org = useMemo(() => ({ divisions: divisionsState, sections: sectionsState, teams: teamsState }), [divisionsState, sectionsState, teamsState]);
  // โหมด api: server กรองตามสิทธิ์มาแล้ว (services/visibility.js) — ไม่กรองซ้ำ กันกฎสองฝั่งเพี้ยนแล้วข้อมูลหาย
  const visibleProjects = useMemo(() => {
    if (isApiMode) return projectsState;
    const viewer = viewerId ? employeesState.find((employee) => String(employee.id) === String(viewerId)) || null : null;
    const ctx = { employees: employeesState, org };
    return projectsState.filter((project) => canSeeProject(project, viewer, ctx));
  }, [projectsState, employeesState, org, viewerId]);
  const visible = useMemo(() => {
    const ids = new Set(visibleProjects.map((project) => projectKey(project.id)));
    const seen = (item) => ids.has(projectKey(item.projectId));
    const tasks = tasksState.filter(seen);
    const taskIds = new Set(tasks.map((task) => String(task.id)));
    return {
      tasks,
      deliverables: deliverablesState.filter(seen),
      activity: activityState.filter((event) => event.projectId == null || seen(event)),
      projectCosts: projectCostsState.filter(seen),
      taskWork: Object.fromEntries(Object.entries(taskWorkState).filter(([taskId]) => taskIds.has(String(taskId)))),
      // แจ้งเตือนที่ผูกโปรเจกต์ที่มองไม่เห็นแล้ว (เช่น ถูกนำออกจากทีม) ไม่แสดง
      notifications: notificationRecipientId ? notificationsState.filter((item) => (
        String(item.employeeId) === String(notificationRecipientId) && (item.projectId == null || seen(item))
      )) : [],
    };
  }, [visibleProjects, tasksState, deliverablesState, activityState, projectCostsState, taskWorkState, notificationsState, notificationRecipientId]);
  const peopleInViewList = useMemo(() => {
    const viewer = viewerId ? employeesState.find((employee) => String(employee.id) === String(viewerId)) || null : null;
    return peopleInView(viewer, { employees: employeesState, org }, visibleProjects);
  }, [employeesState, org, viewerId, visibleProjects]);
  // สิทธิ์ของผู้ใช้ปัจจุบันต่อโปรเจกต์ — หน้าเว็บใช้ซ่อน/แสดงปุ่ม (กฎเดียวกับที่ context เช็กตอนบันทึก)
  const access = useMemo(() => {
    const viewer = viewerId ? employeesState.find((employee) => String(employee.id) === String(viewerId)) || null : null;
    const ctx = { employees: employeesState, org };
    return {
      canManage: (project) => canManageProject(project, viewer, ctx),
      ownsByScope: (project) => ['ADMIN', 'MANAGEMENT'].includes(viewer?.role) && canManageProject(project, viewer, ctx),
      roleIn: (project) => projectRoleOf(project, viewer, ctx),
      isAdmin: viewer?.role === 'ADMIN' && viewer?.isActive !== false,
      // สร้างโปรเจกต์ได้: ทุกคนที่ login (กฎเดียวกับ backend)
      canCreateProject: Boolean(viewer) && viewer.isActive !== false,
      canDeleteProject: (project) => canDeleteProjectBy(viewer, project),
      // สิ่งส่งมอบ: สมาชิกโปรเจกต์ / Owner / Lead / ผู้จัดการในขอบเขต (= assertDeliverableWriter ฝั่ง backend)
      canEditDeliverables: (project) => canWriteDeliverables(viewer, project, ctx),
    };
  }, [employeesState, org, viewerId]);

  // ── โหมด api: โหลดจาก server + ส่งการแก้ตามไปในคิว (context/apiSync.js) ── โหมด mock ข้ามทั้งก้อนนี้
  const mutationRef = useRef(0); // นับการแก้ในหน้าเว็บ — ผลโหลดที่เริ่มก่อนการแก้ล่าสุดจะถูกทิ้ง (กันข้อมูลเด้งกลับ)
  const refreshTimerRef = useRef(null);
  const refreshRef = useRef(() => {});
  const replaceAll = useCallback((snap) => {
    Object.assign(stateRef.current, {
      projects: snap.projects, tasks: snap.tasks, deliverables: snap.deliverables, labels: snap.labels, activity: snap.activity,
      notifications: snap.notifications, employees: snap.employees, teams: snap.teams, divisions: snap.divisions, sections: snap.sections,
    });
    setCurrentEmployees(snap.employees);
    setProjectsState(snap.projects); setTasksState(snap.tasks); setDeliverablesState(snap.deliverables); setLabelsState(snap.labels);
    setActivityState(snap.activity); setNotificationsState(snap.notifications); setEmployeesState(snap.employees); setTeamsState(snap.teams);
    setDivisionsState(snap.divisions); setSectionsState(snap.sections); setTaskWorkState(snap.taskWork); setProjectCostsState(snap.projectCosts);
    pendingUsersRef.current = snap.pendingUsers || [];
    setPendingUsersState(pendingUsersRef.current);
  }, []);
  const scheduleRefresh = useCallback((delay = 800) => {
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => refreshRef.current(), delay);
  }, []);
  const queueRef = useRef(null);
  if (isApiMode && !queueRef.current) {
    queueRef.current = createSyncQueue({
      onError: (err) => {
        setSyncState((s) => ({ ...s, notice: `บันทึกไม่สำเร็จ: ${err.message} — โหลดข้อมูลล่าสุดจาก server แล้ว` }));
        mutationRef.current += 1;
        scheduleRefresh(0);
      },
      onDrained: () => scheduleRefresh(800),
    });
  }
  const refreshFromServer = useCallback(async () => {
    if (!isApiMode) return;
    if (queueRef.current?.isBusy()) return; // คิวว่างเมื่อไหร่ onDrained โหลดให้เอง
    const startedAt = mutationRef.current;
    setSyncState((s) => ({ ...s, loading: true }));
    try {
      const snap = await loadSnapshot({ loggedIn: Boolean(stateRef.current.token) });
      if (startedAt !== mutationRef.current || queueRef.current?.isBusy()) { scheduleRefresh(800); return; }
      replaceAll(snap);
      setSyncState((s) => ({ ...s, loading: false, error: '', lastSyncedAt: Date.now() }));
    } catch (err) {
      setSyncState((s) => ({ ...s, loading: false, error: err.message || 'โหลดข้อมูลจาก server ไม่สำเร็จ' }));
    }
  }, [replaceAll, scheduleRefresh]);
  refreshRef.current = refreshFromServer;
  stateRef.current.token = session?.token || null;
  // โหลดใหม่เมื่อ login / ออกจากระบบ / เปลี่ยนผู้ใช้ · กลับมาที่แท็บ · ทุก 60 วินาทีระหว่างเปิดหน้าอยู่
  useEffect(() => {
    if (!isApiMode) return undefined;
    mutationRef.current += 1;
    refreshRef.current();
    const onFocus = () => { if (document.visibilityState === 'visible') refreshRef.current(); };
    const timer = setInterval(onFocus, 60000);
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [session?.token, session?.guest]);
  const dismissSyncNotice = useCallback(() => setSyncState((s) => ({ ...s, notice: '' })), []);
  const reportApiError = useCallback((err) => {
    setSyncState((s) => ({ ...s, notice: err?.message || 'บันทึกไม่สำเร็จ' }));
  }, []);

  // ส่งตามไป server หลังกฎ mock ผ่าน (result ไม่ว่าง / ไม่มี error) — ฟังก์ชันภายในเรียกตัวดิบ จึงไม่ส่งซ้ำ
  const mirrored = useMemo(() => {
    if (!isApiMode) {
      return { updateTask, deleteTask, updateProject, addProjectMember, assignTeamLeader, removeProjectMember, setProjectMonthlyCost,
        updateDeliverable, deleteDeliverable, updateLabel, deleteLabel, markNotificationsRead, addTaskWorkEntry };
    }
    const send = (label, build) => { if (build) { mutationRef.current += 1; queueRef.current.enqueue(label, build); } };
    const ok = (result) => Boolean(result) && !result.error;
    const getTask = (id) => stateRef.current.tasks.find((task) => String(task.id) === String(id));
    return {
      updateTask: (taskId, updater, event) => {
        const current = getTask(taskId);
        const patch = typeof updater === 'function' ? (current ? updater(current) : null) : updater;
        const result = updateTask(taskId, patch, event);
        if (ok(result)) send('updateTask', taskUpdateRequest(taskId, patch || {}, event, getTask));
        return result;
      },
      deleteTask: (taskId, event) => {
        const result = deleteTask(taskId, event);
        if (result) send('deleteTask', () => ({ method: 'del', url: `/tasks/${taskId}` }));
        return result;
      },
      updateProject: (projectId, patch, event) => {
        const result = updateProject(projectId, patch, event);
        if (ok(result)) send('updateProject', projectUpdateRequest(projectId, patch, event));
        return result;
      },
      addProjectMember: (projectId, employeeId, reason = '') => {
        const result = addProjectMember(projectId, employeeId, reason);
        if (ok(result)) send('addProjectMember', () => ({ method: 'post', url: `/projects/${projectId}/members`, body: { employeeId, reason } }));
        return result;
      },
      assignTeamLeader: (projectId, employeeId, reason) => {
        const result = assignTeamLeader(projectId, employeeId, reason);
        if (ok(result)) send('assignTeamLeader', () => ({ method: 'put', url: `/projects/${projectId}/team-lead`, body: { employeeId: employeeId || null, reason } }));
        return result;
      },
      removeProjectMember: (projectId, employeeId, replacementId, reason) => {
        const result = removeProjectMember(projectId, employeeId, replacementId, reason);
        if (ok(result)) send('removeProjectMember', () => ({ method: 'del', url: `/projects/${projectId}/members/${employeeId}`, body: { replacementId, reason } }));
        return result;
      },
      setProjectMonthlyCost: (projectId, month, amount) => {
        const result = setProjectMonthlyCost(projectId, month, amount);
        if (ok(result)) send('setProjectMonthlyCost', () => ({ method: 'put', url: `/projects/${projectId}/costs/${month}`, body: { amount: Number(amount) } }));
        return result;
      },
      updateDeliverable: (deliverableId, patch, event) => {
        const result = updateDeliverable(deliverableId, patch, event);
        const { source, ...body } = patch || {};
        if (ok(result)) send('updateDeliverable', () => ({ method: 'patch', url: `/deliverables/${deliverableId}`, body }));
        return result;
      },
      deleteDeliverable: (deliverableId) => {
        const result = deleteDeliverable(deliverableId);
        if (ok(result)) send('deleteDeliverable', () => ({ method: 'del', url: `/deliverables/${deliverableId}` }));
        return result;
      },
      updateLabel: (labelId, patch) => {
        if (!['ADMIN', 'MANAGEMENT'].includes(stateRef.current.employees.find((employee) => String(employee.id) === String(stateRef.current.actorId))?.role)) return { error: 'เฉพาะ ADMIN หรือ MANAGEMENT เท่านั้นที่แก้ไขหรือลบป้ายได้' };
        const result = updateLabel(labelId, patch);
        if (ok(result)) send('updateLabel', () => ({ method: 'patch', url: `/labels/${labelId}`, body: { name: result.name, color: result.color } }));
        return result;
      },
      deleteLabel: (labelId) => {
        if (!['ADMIN', 'MANAGEMENT'].includes(stateRef.current.employees.find((employee) => String(employee.id) === String(stateRef.current.actorId))?.role)) return null;
        const result = deleteLabel(labelId);
        if (result) send('deleteLabel', () => ({ method: 'del', url: `/labels/${labelId}` }));
        return result;
      },
      markNotificationsRead: (employeeId) => {
        markNotificationsRead(employeeId);
        if (String(employeeId) === String(stateRef.current.actorId)) send('markNotificationsRead', () => ({ method: 'post', url: '/notifications/read-all' }));
      },
      addTaskWorkEntry: (taskId, kind, entry) => {
        const result = addTaskWorkEntry(taskId, kind, entry);
        if (result) send('addTaskWorkEntry', () => ({ method: 'post', url: `/tasks/${taskId}/comments`, body: { text: entry.text } }));
        return result;
      },
    };
  }, [updateTask, deleteTask, updateProject, addProjectMember, assignTeamLeader, removeProjectMember, setProjectMonthlyCost,
    updateDeliverable, deleteDeliverable, updateLabel, deleteLabel, markNotificationsRead, addTaskWorkEntry]);

  // การสร้าง — โหมด api รอ server (ได้ id จริง) แล้วใส่ state · ผิดกฎ = null / { error } + ข้อความจาก server
  const creators = useMemo(() => {
    // mock ไม่มีคำขอสมัคร — rejectUser ตอบข้อความเดียวกับ server
    const rejectUserMock = () => ({ error: 'ลบได้เฉพาะคำขอที่รออนุมัติ — บัญชีที่ใช้งานแล้วให้ปิดบัญชีแทน' });
    if (!isApiMode) return { createTask, createDeliverable, createLabel, createUser: stableCreateUser, updateUser: stableUpdateUser, rejectUser: rejectUserMock };
    const after = () => { mutationRef.current += 1; scheduleRefresh(800); };
    return {
      createTask: async (values) => {
        try {
          const task = await api.post(`/projects/${values.projectId}/tasks`, {
            title: values.title, description: values.description, category: values.category, priority: values.priority, size: values.size,
            assigneeId: values.assigneeId, reviewerId: values.reviewerId, collaborators: values.collaborators || [],
            startDate: values.startDate || null, dueDate: values.dueDate, labelIds: values.labelIds || [], attachments: values.attachments || [],
            checklist: (values.checklist || []).map((item) => ({ title: item.title, ownerId: item.ownerId || item.createdBy })),
          });
          stateRef.current.tasks = [task, ...stateRef.current.tasks];
          setTasksState(stateRef.current.tasks);
          after();
          return task;
        } catch (err) { reportApiError(err); return null; }
      },
      createDeliverable: async (values) => {
        try {
          const deliverable = await api.post(`/projects/${values.projectId}/deliverables`, values);
          stateRef.current.deliverables = [deliverable, ...stateRef.current.deliverables];
          setDeliverablesState(stateRef.current.deliverables);
          after();
          return deliverable;
        } catch (err) { reportApiError(err); return null; }
      },
      createLabel: async (values) => {
        try {
          const label = await api.post('/labels', { name: values.name, color: values.color });
          stateRef.current.labels = [...stateRef.current.labels, label];
          setLabelsState(stateRef.current.labels);
          return label;
        } catch (err) { reportApiError(err); return null; }
      },
      createUser: async (values) => {
        try {
          const user = await api.post('/users', { ...values, userid: values.id || '' });
          stateRef.current.employees = [...stateRef.current.employees, user];
          setCurrentEmployees(stateRef.current.employees);
          setEmployeesState(stateRef.current.employees);
          after();
          return { ok: true, user };
        } catch (err) { return { error: err.message }; }
      },
      updateUser: async (userId, values) => {
        try {
          const user = await api.patch(`/users/${userId}`, values);
          const wasPending = pendingUsersRef.current.some((person) => String(person.id) === String(userId));
          if (wasPending && !user.pendingApproval) {
            // อนุมัติแล้ว → ย้ายจากคำขอไปเป็นผู้ใช้ปกติ
            pendingUsersRef.current = pendingUsersRef.current.filter((person) => String(person.id) !== String(userId));
            setPendingUsersState(pendingUsersRef.current);
            stateRef.current.employees = [...stateRef.current.employees, user];
          } else if (wasPending) {
            pendingUsersRef.current = pendingUsersRef.current.map((person) => (String(person.id) === String(userId) ? { ...person, ...user } : person));
            setPendingUsersState(pendingUsersRef.current);
          } else {
            stateRef.current.employees = stateRef.current.employees.map((employee) => (String(employee.id) === String(userId) ? { ...employee, ...user } : employee));
          }
          setCurrentEmployees(stateRef.current.employees);
          setEmployeesState(stateRef.current.employees);
          after();
          return { ok: true, user };
        } catch (err) { return { error: err.message }; }
      },
      // ปฏิเสธคำขอสมัคร = ลบบัญชีที่รออนุมัติ (server ลบได้เฉพาะ pending)
      rejectUser: async (userId) => {
        try {
          await api.del(`/users/${userId}`);
          pendingUsersRef.current = pendingUsersRef.current.filter((person) => String(person.id) !== String(userId));
          setPendingUsersState(pendingUsersRef.current);
          after();
          return { ok: true };
        } catch (err) { return { error: err.message }; }
      },
    };
  }, [createTask, createDeliverable, createLabel, stableCreateUser, stableUpdateUser, reportApiError, scheduleRefresh]);

  const value = useMemo(() => ({
    employees: employeesState, departments: sectionsState, divisions: divisionsState, org,
    viewer: viewerId ? employeesState.find((employee) => String(employee.id) === String(viewerId)) || null : null,
    createUser: creators.createUser, updateUser: creators.updateUser, access,
    // คำขอสมัครที่รออนุมัติ (ADMIN · โหมด api) — อนุมัติ = updateUser(id, { ...สังกัด, isActive: true }) · ปฏิเสธ = rejectUser(id)
    pendingUsers: pendingUsersState, rejectUser: creators.rejectUser,
    // โครงองค์กร (ADMIN · /admin/org)
    saveOrgItem, deleteOrgItem,
    // โหมดข้อมูล + สถานะซิงก์ (โหมด api) — components/common/DataSyncBanner.js
    dataSource: DATA_SOURCE, sync: syncState, refreshFromServer, dismissSyncNotice,
    // คนที่ผู้ใช้ปัจจุบันเห็นภาระงาน (Workload / หน้าหลัก / รายงาน) — employees ยังเป็นรายชื่อเต็มไว้ให้เลือกคนเข้าโปรเจกต์
    peopleInView: peopleInViewList,
    projects: visibleProjects, teams: teamsState, setProjects, updateProject: mirrored.updateProject, addProjectMember: mirrored.addProjectMember,
    assignTeamLeader: mirrored.assignTeamLeader, removeProjectMember: mirrored.removeProjectMember,
    tasks: visible.tasks, setTasks: setTasksState, updateTasksAndSyncProjects, createTask: creators.createTask, updateTask: mirrored.updateTask, deleteTask: mirrored.deleteTask,
    deliverables: visible.deliverables, createDeliverable: creators.createDeliverable, updateDeliverable: mirrored.updateDeliverable, deleteDeliverable: mirrored.deleteDeliverable,
    labels: labelsState, createLabel: creators.createLabel, updateLabel: mirrored.updateLabel, deleteLabel: mirrored.deleteLabel,
    activity: visible.activity, recordActivity,
    notifications: visible.notifications, addNotification, markNotificationsRead: mirrored.markNotificationsRead,
    taskWork: visible.taskWork, addTaskWorkEntry: mirrored.addTaskWorkEntry,
    projectCosts: visible.projectCosts, setProjectMonthlyCost: mirrored.setProjectMonthlyCost,
    actorId, setActorId,
  }), [access, peopleInViewList, employeesState, pendingUsersState, saveOrgItem, deleteOrgItem, sectionsState, divisionsState, org, viewerId, creators, mirrored, syncState, refreshFromServer, dismissSyncNotice,
    visibleProjects, visible, teamsState, setProjects, updateTasksAndSyncProjects, labelsState, recordActivity, addNotification, actorId, setActorId]);

  return <MockDataContext.Provider value={value}>{children}</MockDataContext.Provider>;
}

export function useMockData() {
  const context = useContext(MockDataContext);
  if (!context) throw new Error('useMockData ต้องถูกใช้ภายใน <MockDataProvider>');
  return context;
}
