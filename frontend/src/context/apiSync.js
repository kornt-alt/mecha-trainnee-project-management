// frontend/src/context/apiSync.js — ส่งการแก้ข้อมูลไป backend ตามลำดับ (โหมด api เท่านั้น · ไม่มี React)
//
// แนวคิด: MockDataContext ใช้กฎ mock ตัดสินทันที (UI ไม่ต้องรอ) แล้วต่อคิวคำขอไป server ทีละอัน (FIFO)
//   - คำขอสร้างจากข้อมูลล่าสุดตอนถึงคิว (build เป็นฟังก์ชัน) — รายการเช็กลิสต์ใหม่ที่ยังใช้ id ชั่วคราวถูกแปลงด้วย idMap
//   - server ไม่ยอม (403 / 409 / …) → แจ้ง onError ด้วยข้อความไทยจาก server · ทิ้งคิวที่เหลือ · ให้ context โหลดใหม่ (= ย้อนกลับ)
//   - คิวว่างแล้ว → onDrained (context โหลดข้อมูลใหม่จาก server เพื่อรับ activity / แจ้งเตือน / id จริง)
// การสร้าง (งาน / สิ่งส่งมอบ / ป้าย / ผู้ใช้) ไม่ผ่านคิว — รอ server ตอบก่อนแล้วค่อยใส่ state (ไม่ต้องมี id ชั่วคราว)
import { api } from '../utils/api';

// ── คิว ──────────────────────────────────────────────────────────────────
export function createSyncQueue({ onError, onDrained } = {}) {
  const queue = [];
  const idMap = new Map(); // id ชั่วคราวของรายการเช็กลิสต์ → id จริงจาก server
  let running = false;

  const mapId = (id) => (idMap.has(String(id)) ? idMap.get(String(id)) : id);

  const run = async () => {
    if (running) return;
    running = true;
    while (queue.length) {
      const job = queue[0];
      try {
        const request = job.build(mapId);
        if (request) {
          const data = await api[request.method](request.url, request.body);
          (data?.insertedChecklist || []).forEach(({ tempId, id }) => { if (tempId != null) idMap.set(String(tempId), id); });
        }
        queue.shift();
      } catch (err) {
        queue.length = 0;
        running = false;
        onError?.(err, job.label);
        return;
      }
    }
    running = false;
    onDrained?.();
  };

  return {
    // build(mapId) → { method: 'post'|'patch'|'put'|'del', url, body } หรือ null (ไม่ต้องส่ง)
    enqueue(label, build) {
      queue.push({ label, build });
      run();
    },
    isBusy: () => running || queue.length > 0,
    mapId,
  };
}

// ── แปลงการเรียก updateTask ของ mock เป็นเส้น API ─────────────────────────
// event.type มาจากปุ่มในหน้าเว็บ (TaskDetailModal / ProjectBoard / TaskFormModal) — ตรงตามตารางใน docs/api-contract.md หัวข้อ Tasks
const ACTION_BY_EVENT = {
  task_started: 'start', task_started_by_project_lead: 'start',
  task_reopened: 'reopen',
  task_review_submitted: 'submit', task_review_submitted_by_project_lead: 'submit',
  task_review_approved: 'approve', task_review_approved_by_project_lead: 'approve',
  task_changes_requested: 'request-changes',
  task_review_withdrawn: 'withdraw',
  task_completed_self_review: 'complete',
  task_reopened_after_completion: 'reopen-completed',
};
const DETAIL_FIELDS = ['title', 'description', 'category', 'priority', 'size', 'startDate', 'dueDate', 'reviewerId', 'collaborators', 'labelIds', 'attachments'];

// เช็กลิสต์ทั้งชุดจาก state ล่าสุด · id ชั่วคราวที่ server ให้ id จริงแล้วแปลงก่อนส่ง
const checklistItems = (task, mapId) => (task?.checklist || []).map((item) => ({
  id: mapId(item.id), title: item.title, completed: Boolean(item.completed), ownerId: item.ownerId || item.createdBy || null,
  dueDate: item.dueDate || null,
}));

// getTask(id) = งานล่าสุดใน state ตอนถึงคิว · คืน build(mapId) หรือ null (ไม่ต้องส่ง)
export function taskUpdateRequest(taskId, patch, event, getTask) {
  const type = String(event?.type || '');
  const url = `/tasks/${taskId}`;
  if (ACTION_BY_EVENT[type]) {
    const action = ACTION_BY_EVENT[type];
    return () => ({ method: 'post', url: `${url}/${action}`, body: event?.reason ? { reason: event.reason } : {} });
  }
  if (type === 'task_assignee_changed') return () => ({ method: 'post', url: `${url}/reassign`, body: { assigneeId: patch.assigneeId, reason: event?.reason || '' } });
  if (type === 'task_blocked') return () => ({ method: 'post', url: `${url}/block`, body: { reason: event?.reason || '' } });
  if (type === 'task_unblocked') return () => ({ method: 'del', url: `${url}/block` });
  if (type.startsWith('checklist_')) return (mapId) => ({ method: 'put', url: `${url}/checklist`, body: { items: checklistItems(getTask(taskId), mapId) } });
  // แก้รายละเอียด (ฟอร์มแก้ไขงาน) — ส่งเฉพาะ field ที่แก้ได้ + เช็กลิสต์ทั้งชุดถ้ามีใน patch
  return (mapId) => {
    const task = getTask(taskId);
    if (!task) return null;
    const body = {};
    DETAIL_FIELDS.forEach((key) => { if (Object.prototype.hasOwnProperty.call(patch, key)) body[key] = task[key]; });
    if (body.priority === 'none') body.priority = null;
    if (Object.prototype.hasOwnProperty.call(patch, 'checklist')) body.checklist = checklistItems(task, mapId);
    return Object.keys(body).length ? { method: 'patch', url, body } : null;
  };
}

// ── แปลงการเรียก updateProject (ขั้นตอนปิดโปรเจกต์) ─────────────────────────
const CLOSURE_BY_EVENT = { project_closure_submitted: 'submit', project_closure_approved: 'approve', project_closure_returned: 'return' };
export function projectUpdateRequest(projectId, patch, event) {
  const step = CLOSURE_BY_EVENT[String(event?.type || '')];
  if (step) return () => ({ method: 'post', url: `/projects/${projectId}/closure/${step}`, body: event?.reason ? { reason: event.reason } : {} });
  const body = { ...patch };
  delete body.closure;
  return Object.keys(body).length ? () => ({ method: 'patch', url: `/projects/${projectId}`, body }) : null;
}

// ── โหลดข้อมูลทั้งหมดจาก server (หลัง login / ทุก 60 วินาที / กลับมาที่แท็บ / หลังคิวว่าง) ──
// คืน snapshot shape เดียวกับ state ของ MockDataContext · loggedIn = มี token (ไม่งั้นโหลดแบบผู้เยี่ยมชม — เห็นแค่ public)
export async function loadSnapshot({ loggedIn }) {
  const me = loggedIn ? (await api.get('/auth/me')).user : null;
  const get = (url, fallback = []) => api.get(url).catch((err) => { if (err.status === 401 || err.status === 403) return fallback; throw err; });
  const [org, employees, labels, projects, tasks, deliverables, activity, projectCosts, comments, notifications] = await Promise.all([
    api.get('/org'),
    me?.role === 'ADMIN' ? api.get('/users') : api.get('/employees'),
    api.get('/labels'),
    api.get('/projects'),
    api.get('/tasks'),
    api.get('/deliverables'),
    api.get('/activities?limit=500'),
    api.get('/costs'),
    loggedIn ? get('/tasks/comments') : [],
    loggedIn ? get('/notifications') : [],
  ]);
  const taskWork = {};
  comments.forEach((comment) => {
    const key = String(comment.taskId);
    if (!taskWork[key]) taskWork[key] = { comments: [] };
    taskWork[key].comments.push(comment);
  });
  // คำขอสมัครที่รออนุมัติ (มีแค่ใน GET /users ของ ADMIN) แยกออก — ไม่ให้ไปโผล่ในรายชื่อเลือกคน / ภาระงาน
  const pendingUsers = employees.filter((person) => person.pendingApproval);
  // บัญชีของผู้ใช้เองจาก /auth/me (มี scope ล่าสุดเสมอ) ทับรายการพนักงาน
  const people = employees.filter((person) => !person.pendingApproval).map((person) => (me && String(person.id) === String(me.employeeId)
    ? { ...person, role: me.role, sectionIds: me.sectionIds, scope: me.scope }
    : person));
  return {
    me, divisions: org.divisions, sections: org.sections, teams: org.teams, employees: people, pendingUsers,
    labels, projects, tasks, deliverables, activity, projectCosts, taskWork, notifications,
  };
}
