// backend/routes/projects.js — อ่านโปรเจกต์ + ข้อมูลใน workspace (tasks / deliverables / activities)
//
// mount ที่ `${APP_BASE}/api/projects` · guest อ่านได้เฉพาะ public (optionalLogin + services/visibility.js)
// เส้นเขียนที่รองรับใน workflow: สร้างโปรเจกต์และสร้าง/มอบหมายงาน
// การแก้ไข/ลบชนิดอื่นยังให้ middleware/notImplemented.js ตอบ 501
'use strict';

const express = require('express');
const projects = require('../db/projects');
const tasks = require('../db/tasks');
const workspace = require('../db/workspace');
const { STATUSES, view } = require('../services/projects');
const taskService = require('../services/tasks');
const { deliverableView, activityView } = require('../services/views');
const { optionalLogin, requireAdmin } = require('../middleware/auth');
const { createWorkflowService } = require('../services/workflow');
const { AppError, wrap } = require('../middleware/errorHandler');
const mutations = require('../db/projectMutations');
const taskMutations = require('../db/taskMutations');
const { execute } = require('../db/pool');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();
const workflow = createWorkflowService();
router.use(optionalLogin);

const registerProjectCreationRoute = (targetRouter, workflowService) => targetRouter.post('/', requireAdmin, wrap(async (req, res) => {
  res.status(201).json(await workflowService.createProject({ actorId: req.user.userid, body: req.body }));
}));

registerProjectCreationRoute(router, workflow);

router.post('/:id/tasks', requireAdmin, wrap(async (req, res) => {
  res.status(201).json(await workflow.createTask({ actorId: req.user.userid, projectId: req.params.id, body: req.body }));
}));

const NOT_FOUND = 'ไม่พบโปรเจกต์';

// id ต้องเป็นเลขจำนวนเต็มบวก — กัน /projects/abc ไปถึง SQL
const parseId = (v) => {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(NOT_FOUND, 404);
  return id;
};

// ⚠️ ทุกเส้นลูกต้องผ่านตัวนี้ก่อน — ไม่มีสิทธิ์เห็น = 404 เหมือนไม่มีอยู่
const mustManage = async (req) => { const row = await mustSee(req); if (req.user?.role !== 'ADMIN' && row.manager_id !== req.user?.userid && row.team_lead_id !== req.user?.userid) throw new AppError('ไม่มีสิทธิ์จัดการโปรเจกต์นี้', 403); return row; };

const mustSee = async (req) => {
  const row = await projects.findVisibleById(req.user, parseId(req.params.id));
  if (!row) throw new AppError(NOT_FOUND, 404);
  return row;
};

// GET /projects?status=in_progress
router.post('/', requireLogin, wrap(async (req, res) => {
  const b = req.body || {}; if (!String(b.name || '').trim()) throw new AppError('กรอกชื่อโปรเจกต์', 400);
  const id = await mutations.insertProject({ ...b, name: String(b.name).trim() }, req.user);
  res.status(201).json({ id });
}));
router.patch('/:id/team-lead', requireLogin, wrap(async (req,res)=>{ const project=await mustManage(req); const userid=req.body?.userid ? String(req.body.userid) : null; const reason=String(req.body?.reason||'').trim(); if(!reason || reason.length>500) throw new AppError('กรุณาระบุเหตุผลไม่เกิน 500 ตัวอักษร',400); if(userid && userid===String(project.manager_id)) throw new AppError('Owner ไม่สามารถเป็น Team Lead ซ้ำได้',400); const previousTeamLeadId=project.team_lead_id||null; await mutations.assignTeamLead(project.id,userid); await workspace.recordActivity({projectId:project.id,actorId:req.user.userid,type:'project_team_lead_changed',description:'เปลี่ยน Team Lead ของโปรเจกต์',meta:{reason,previousTeamLeadId,newTeamLeadId:userid}}); res.json({ok:true}); }));
router.patch('/:id', requireLogin, wrap(async (req, res) => {
  const project = await mustSee(req); if (req.user.role !== 'ADMIN' && project.manager_id !== req.user.userid && project.team_lead_id !== req.user.userid) throw new AppError('ไม่มีสิทธิ์แก้ไขโปรเจกต์นี้', 403);
  await mutations.updateProject(project.id, req.body || {}); res.json({ ok: true });
}));
router.delete('/:id', requireLogin, wrap(async (req, res) => {
  const project = await mustSee(req); if (req.user.role !== 'ADMIN' && project.manager_id !== req.user.userid && project.team_lead_id !== req.user.userid) throw new AppError('ไม่มีสิทธิ์ลบโปรเจกต์นี้', 403);
  await mutations.deleteProject(project.id); res.json({ ok: true });
}));

router.get('/', wrap(async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  if (status && !STATUSES.includes(status)) throw new AppError('สถานะไม่ถูกต้อง', 400);
  res.json((await projects.listVisible(req.user, { status })).map(view));
}));

router.get('/:id', wrap(async (req, res) => {
  const row=await mustSee(req); res.json({...view(row), canManage: req.user?.role==='ADMIN' || String(row.manager_id)===String(req.user?.userid) || String(row.team_lead_id)===String(req.user?.userid)});
}));

router.post('/:id/tasks', requireLogin, wrap(async (req, res) => {
  await mustManage(req); const b=req.body||{}; if(!String(b.title||'').trim()) throw new AppError('กรอกชื่องาน',400);
  const id=await taskMutations.insertTask(req.params.id,{...b,title:String(b.title).trim()},req.user); await workspace.recordActivity({projectId:req.params.id,taskId:id,actorId:req.user.userid,type:'task_created',description:`สร้างงาน “${b.title}”`}); res.status(201).json({id});
}));
router.patch('/:id/tasks/:taskId', requireLogin, wrap(async (req,res)=>{ const project = await mustManage(req); const task = (await tasks.listByProject(project.id)).find((item) => String(item.id) === String(req.params.taskId)); if (!task) throw new AppError('ไม่พบงานในโปรเจกต์นี้', 404); await taskMutations.updateTask(task.id,req.body||{}); await workspace.recordActivity({projectId:project.id,taskId:task.id,actorId:req.user.userid,type:'task_updated',description:`แก้ไขงาน “${task.title}”`}); res.json({ok:true}); }));
router.delete('/:id/tasks/:taskId', requireLogin, wrap(async (req,res)=>{ const project = await mustManage(req); const task = (await tasks.listByProject(project.id)).find((item) => String(item.id) === String(req.params.taskId)); if (!task) throw new AppError('ไม่พบงานในโปรเจกต์นี้', 404); await taskMutations.removeTask(task.id); await workspace.recordActivity({projectId:project.id,actorId:req.user.userid,type:'task_deleted',description:`ลบงาน “${task.title}”`}); res.json({ok:true}); }));
router.post('/:id/tasks/:taskId/checklist', requireLogin, wrap(async(req,res)=>{ await mustManage(req); const b=req.body||{}; if(!String(b.title||'').trim()) throw new AppError('กรอกรายการเช็กลิสต์',400); const itemId=await taskMutations.addChecklist(req.params.taskId,b,req.user); await workspace.recordActivity({projectId:req.params.id,taskId:req.params.taskId,actorId:req.user.userid,type:'checklist_created',description:`เพิ่มรายการตรวจสอบ “${b.title}”`}); res.status(201).json({id:itemId}); }));
router.patch('/:id/tasks/:taskId/checklist/:itemId', requireLogin, wrap(async(req,res)=>{ const project=await mustManage(req); const task=(await tasks.listByProject(project.id)).find((x)=>String(x.id)===String(req.params.taskId)); if(!task) throw new AppError('ไม่พบงานในโปรเจกต์นี้',404); await taskMutations.updateChecklist(req.params.itemId,req.body||{}); await workspace.recordActivity({projectId:project.id,taskId:task.id,actorId:req.user.userid,type:'checklist_updated',description:'แก้ไขรายการตรวจสอบ'}); res.json({ok:true}); }));
router.delete('/:id/tasks/:taskId/checklist/:itemId', requireLogin, wrap(async(req,res)=>{ const project=await mustManage(req); const task=(await tasks.listByProject(project.id)).find((x)=>String(x.id)===String(req.params.taskId)); if(!task) throw new AppError('ไม่พบงานในโปรเจกต์นี้',404); await taskMutations.removeChecklist(req.params.itemId); await workspace.recordActivity({projectId:project.id,taskId:task.id,actorId:req.user.userid,type:'checklist_deleted',description:'ลบรายการตรวจสอบ'}); res.json({ok:true}); }));

router.post('/:id/members', requireLogin, wrap(async(req,res)=>{ const project=await mustManage(req); const userid=String(req.body?.userid||''); if(!userid) throw new AppError('เลือกสมาชิก',400); await mutations.addMember(project.id,userid); res.status(201).json({ok:true}); }));
router.delete('/:id/members/:userid', requireLogin, wrap(async(req,res)=>{ const project=await mustManage(req); if(String(project.manager_id)===String(req.params.userid)||String(project.team_lead_id)===String(req.params.userid)) throw new AppError('ไม่สามารถนำ Owner หรือ Team Lead ออก',409); await mutations.removeMember(project.id,req.params.userid); res.json({ok:true}); }));
router.get('/:id/tasks', wrap(async (req, res) => {
  const project = await mustSee(req);
  const rows = await tasks.listByProject(project.id);
  const checklist = taskService.groupChecklist(await tasks.listChecklistByTaskIds(rows.map((t) => t.id)));
  res.json(rows.map((t) => taskService.view(t, checklist)));
}));

router.post('/:id/deliverables', requireLogin, wrap(async (req,res)=>{ const project=await mustManage(req); const b=req.body||{}; if(!String(b.title||'').trim()) throw new AppError('กรอกชื่อสิ่งที่ส่งมอบ',400); const id=await workspace.createDeliverable(project.id,{...b,title:String(b.title).trim()}); await workspace.recordActivity({projectId:project.id,deliverableId:id,actorId:req.user.userid,type:'deliverable_created',description:`สร้างสิ่งที่ส่งมอบ “${b.title}”`}); res.status(201).json({id}); }));
router.patch('/:id/deliverables/:deliverableId', requireLogin, wrap(async(req,res)=>{ const project=await mustManage(req); const item=(await workspace.listDeliverables(project.id)).find(x=>String(x.id)===String(req.params.deliverableId)); if(!item) throw new AppError('ไม่พบสิ่งที่ส่งมอบ',404); await workspace.updateDeliverable(item.id,req.body||{}); await workspace.recordActivity({projectId:project.id,deliverableId:item.id,actorId:req.user.userid,type:'deliverable_updated',description:`แก้ไขสิ่งที่ส่งมอบ “${item.title}”`}); res.json({ok:true}); }));
router.delete('/:id/deliverables/:deliverableId', requireLogin, wrap(async(req,res)=>{ const project=await mustManage(req); const item=(await workspace.listDeliverables(project.id)).find(x=>String(x.id)===String(req.params.deliverableId)); if(!item) throw new AppError('ไม่พบสิ่งที่ส่งมอบ',404); await workspace.deleteDeliverable(item.id); await workspace.recordActivity({projectId:project.id,actorId:req.user.userid,type:'deliverable_deleted',description:`ลบสิ่งที่ส่งมอบ “${item.title}”`}); res.json({ok:true}); }));
router.get('/:id/deliverables', wrap(async (req, res) => {
  const project = await mustSee(req);
  res.json((await workspace.listDeliverables(project.id)).map(deliverableView));
}));

router.get('/:id/activities', wrap(async (req, res) => {
  const project = await mustSee(req);
  res.json((await workspace.listActivities(project.id)).map(activityView));
}));

module.exports = router;
module.exports.registerProjectCreationRoute = registerProjectCreationRoute;
