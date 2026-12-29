// backend/services/tasks.js — แปลงแถวงาน + checklist + ความคิดเห็นจาก DB เป็น JSON ตาม docs/api-contract.md
//
// shape = task ใน frontend/src/data/mockData.js / MockDataContext.createTask()
// statusLabel ไม่ส่ง — frontend แปลงจาก status เอง (utils/labels.js)
'use strict';

const { parseJson, splitList } = require('../utils/json');

// ⚠️ ต้องตรงกับ ENUM ใน db/schema.sql และ taskStatuses ใน frontend/src/context/MockDataContext.js
const TASK_STATUSES = ['not_started', 'in_progress', 'pending_review', 'completed'];
const TASK_SIZES = ['small', 'medium', 'large'];

const checklistView = (c) => ({
  id: c.id,
  title: c.title,
  completed: !!Number(c.completed),
  completedBy: c.completed_by ?? null,
  completedAt: c.completed_at ?? null,
  createdBy: c.created_by ?? null,
  ownerId: c.owner_id ?? c.created_by ?? null,
  dueDate: c.due_date ?? null,
});

// checklistByTask = Map<task_id, rows[]> จาก groupChecklist()
const view = (t, checklistByTask = new Map()) => ({
  id: t.id,
  projectId: t.project_id,
  projectName: t.project_name ?? '',
  title: t.title,
  description: t.description ?? '',
  category: t.category ?? null,
  status: t.status,
  priority: t.priority ?? 'none',
  size: t.size || 'medium',
  assigneeId: t.assignee_id ?? null,
  reviewerId: t.reviewer_id ?? null,
  collaborators: splitList(t.collaborator_ids),
  startDate: t.start_date ?? null,
  dueDate: t.due_date ?? null,
  progress: Number(t.progress) || 0,
  estimatedHours: Number(t.estimated_hours) || 0,
  plannedAllocations: parseJson(t.planned_allocations, []),
  assignmentHistory: parseJson(t.assignment_history, []),
  reviewHistory: parseJson(t.review_history, []),
  statusHistory: parseJson(t.status_history, []),
  attachments: parseJson(t.attachments, []),
  labelIds: splitList(t.label_ids, { asNumber: true }),
  checklist: (checklistByTask.get(t.id) || []).map(checklistView),
  reviewSubmittedBy: t.review_submitted_by ?? null,
  reviewSubmittedAt: t.review_submitted_at ?? null,
  reviewLastReason: t.review_last_reason ?? null,
  blocked: t.blocked_at ? { reason: t.blocked_reason ?? '', by: t.blocked_by ?? null, at: t.blocked_at } : null,
  createdBy: t.created_by ?? null,
  createdAt: t.created_at,
  updatedAt: t.updated_at,
});

const groupChecklist = (rows) => {
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.task_id)) map.set(row.task_id, []);
    map.get(row.task_id).push(row);
  }
  return map;
};

// ความคิดเห็น = entry ใน MockDataContext.taskWork[taskId].comments
const commentView = (c) => ({
  id: c.id, taskId: c.task_id, projectId: c.project_id, actorId: c.actor_id ?? null,
  text: c.text, source: c.source || 'user', timestamp: c.created_at,
});

module.exports = { TASK_STATUSES, TASK_SIZES, view, groupChecklist, checklistView, commentView };
