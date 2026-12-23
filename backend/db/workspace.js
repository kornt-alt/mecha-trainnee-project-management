// backend/db/workspace.js — SQL อ่านข้อมูลลูกของโปรเจกต์ที่ไม่ใช่งาน: deliverables, activities
//
// ⚠️ ไม่เช็คสิทธิ์ — เรียกหลัง db/projects.findVisibleById() ผ่านแล้วเท่านั้น
'use strict';

const { query } = require('./pool');

const listDeliverables = async (projectId) => {
  const [rows] = await query(
    `SELECT id, project_id, title, description, related_task_id, responsible_id,
       DATE_FORMAT(due_date, '%Y-%m-%d') AS due_date, status, attachments, created_at, updated_at
     FROM deliverables WHERE project_id = ? ORDER BY id`,
    [Number(projectId)]
  );
  return rows;
};

// ใหม่ → เก่า (เหมือน activity ใน MockDataContext ที่ prepend เสมอ)
const listActivities = async (projectId) => {
  const [rows] = await query(
    `SELECT a.id, a.project_id, p.name AS project_name, a.task_id, a.deliverable_id, a.actor_id, a.type,
       a.description, a.meta, a.created_at
     FROM activities a JOIN projects p ON p.id = a.project_id
     WHERE a.project_id = ? ORDER BY a.created_at DESC, a.id DESC`,
    [Number(projectId)]
  );
  return rows;
};

const createDeliverable = async (projectId, b) => { const { execute } = require('./pool'); const [r] = await execute('INSERT INTO deliverables (project_id,title,description,related_task_id,responsible_id,due_date,status,attachments) VALUES (?,?,?,?,?,?,?,?)',[Number(projectId),String(b.title).trim(),b.description||null,b.relatedTaskId||null,b.responsibleId||null,b.dueDate||null,b.status||'pending',JSON.stringify(b.attachments||[])]); return r.insertId; };
const updateDeliverable = async (id,b) => { const { execute }=require('./pool'); const map={title:'title',description:'description',relatedTaskId:'related_task_id',responsibleId:'responsible_id',dueDate:'due_date',status:'status',attachments:'attachments'}; const sets=[];const p=[];for(const [k,c] of Object.entries(map))if(b[k]!==undefined){sets.push(`${c}=?`);p.push(c==='attachments'?JSON.stringify(b[k]):(b[k] === '' ? null:b[k]));}if(!sets.length)return; p.push(Number(id));await execute(`UPDATE deliverables SET ${sets.join(', ')},updated_at=NOW() WHERE id=?`,p); };
const recordActivity = async ({ projectId, taskId=null, deliverableId=null, actorId, type, description, meta=null }) => { const { execute }=require('./pool'); await execute('INSERT INTO activities (project_id,task_id,deliverable_id,actor_id,type,description,meta) VALUES (?,?,?,?,?,?,?)',[Number(projectId),taskId?Number(taskId):null,deliverableId?Number(deliverableId):null,actorId,type,description,meta?JSON.stringify(meta):null]); };
const deleteDeliverable = async (id) => { const { execute }=require('./pool'); await execute('DELETE FROM deliverables WHERE id=?',[Number(id)]); };
module.exports = { listDeliverables, listActivities, createDeliverable, updateDeliverable, deleteDeliverable, recordActivity };
