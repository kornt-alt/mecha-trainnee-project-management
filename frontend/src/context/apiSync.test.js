// frontend/src/context/apiSync.test.js — เทสการแปลงคำสั่ง mock → เส้น API และคิวส่ง server (โหมด api)
// ตารางเส้นต้องตรงกับ docs/api-contract.md หัวข้อ 4 และ backend/routes/tasks.js / projects.js
import { createSyncQueue, projectUpdateRequest, taskUpdateRequest } from './apiSync';
import { api } from '../utils/api';

jest.mock('../utils/api', () => ({ api: { post: jest.fn(), patch: jest.fn(), put: jest.fn(), del: jest.fn(), get: jest.fn() } }));

const identity = (id) => id;
const task = { id: 7, title: 'งาน', priority: 'none', size: 'large', dueDate: '2027-01-01', checklist: [{ id: 'tmp-1', title: 'A', completed: true, createdBy: 'emp-1' }] };
const getTask = () => task;

test('event type ของปุ่มสถานะ → POST /tasks/:id/<action>', () => {
  const cases = {
    task_started: 'start', task_started_by_project_lead: 'start', task_reopened: 'reopen',
    task_review_submitted: 'submit', task_review_submitted_by_project_lead: 'submit',
    task_review_approved: 'approve', task_review_approved_by_project_lead: 'approve',
    task_changes_requested: 'request-changes', task_review_withdrawn: 'withdraw', task_completed_self_review: 'complete',
    task_reopened_after_completion: 'reopen-completed',
  };
  Object.entries(cases).forEach(([type, action]) => {
    const request = taskUpdateRequest(7, { status: 'x' }, { type, reason: 'เหตุผล' }, getTask)(identity);
    expect(request).toEqual({ method: 'post', url: `/tasks/7/${action}`, body: { reason: 'เหตุผล' } });
  });
});

test('โอนงาน / แจ้งติดปัญหา / เช็กลิสต์ / แก้รายละเอียด', () => {
  expect(taskUpdateRequest(7, { assigneeId: 'emp-2' }, { type: 'task_assignee_changed', reason: 'ลา' }, getTask)(identity))
    .toEqual({ method: 'post', url: '/tasks/7/reassign', body: { assigneeId: 'emp-2', reason: 'ลา' } });
  expect(taskUpdateRequest(7, {}, { type: 'task_unblocked' }, getTask)(identity)).toEqual({ method: 'del', url: '/tasks/7/block' });
  const checklist = taskUpdateRequest(7, { checklist: [] }, { type: 'checklist_updated' }, getTask)((id) => (id === 'tmp-1' ? 55 : id));
  expect(checklist).toEqual({ method: 'put', url: '/tasks/7/checklist', body: { items: [{ id: 55, title: 'A', completed: true, ownerId: 'emp-1', dueDate: null }] } });
  const details = taskUpdateRequest(7, { title: 'x', priority: 'none', size: 'large', assigneeId: 'emp-1' }, { type: 'task_updated' }, getTask)(identity);
  expect(details).toEqual({ method: 'patch', url: '/tasks/7', body: { title: 'งาน', priority: null, size: 'large' } });
});

test('ขั้นตอนปิดโปรเจกต์ → POST /projects/:id/closure/<step>', () => {
  expect(projectUpdateRequest(3, { closure: {} }, { type: 'project_closure_returned', reason: 'แก้' })())
    .toEqual({ method: 'post', url: '/projects/3/closure/return', body: { reason: 'แก้' } });
  expect(projectUpdateRequest(3, { closure: {} }, { type: 'project_closure_approved' })().url).toBe('/projects/3/closure/approve');
});

test('คิวส่งตามลำดับ · เก็บ id จริงของรายการเช็กลิสต์ใหม่ · ผิดพลาดแล้วทิ้งคิวที่เหลือ', async () => {
  const order = [];
  api.put.mockImplementation(async (url) => { order.push(url); return { insertedChecklist: [{ tempId: 'tmp-9', id: 99 }] }; });
  api.post.mockImplementationOnce(async (url) => { order.push(url); throw Object.assign(new Error('ไม่มีสิทธิ์'), { status: 403 }); });
  const onError = jest.fn();
  const onDrained = jest.fn();
  const queue = createSyncQueue({ onError, onDrained });
  queue.enqueue('a', () => ({ method: 'put', url: '/a' }));
  queue.enqueue('b', () => ({ method: 'post', url: '/b' }));
  queue.enqueue('c', () => ({ method: 'put', url: '/c' }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(order).toEqual(['/a', '/b']);
  expect(queue.mapId('tmp-9')).toBe(99);
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onDrained).not.toHaveBeenCalled();
  expect(queue.isBusy()).toBe(false);
});
