#!/usr/bin/env node
// mcp/server.js — MCP server แบบอ่านอย่างเดียวของระบบ MECHA Project Management (stdio JSON-RPC 2.0 ไม่มี dependency)
//
// ให้ Claude (Claude Code / Desktop) ถามข้อมูลโปรเจกต์ / งาน / ภาระงานผ่าน API จริง ด้วย token ส่วนตัว (pmt_…)
// สิทธิ์ = สิทธิ์ของเจ้าของ token (กฎ visibility เดิมทุกข้อ) · token อ่านอย่างเดียว เขียนอะไรไม่ได้
// env: PM_API_BASE (เช่น http://server/PROJECT-MANAGEMENT/api) · PM_TOKEN (สร้างด้วย npm run token:create ใน backend)
// ⚠️ stdout ใช้คุยโปรโตคอลเท่านั้น — log ทุกอย่างลง stderr
// วิธีตั้งค่า: mcp/README.md
'use strict';

const readline = require('readline');
const { createApi } = require('./lib/api');
const { workloadSummary } = require('./lib/workload');

const PROTOCOL_VERSION = '2024-11-05';
const api = createApi({ base: process.env.PM_API_BASE, token: process.env.PM_TOKEN });
const log = (...args) => console.error('[pm-mcp]', ...args);

const TOOLS = [
  {
    name: 'list_projects',
    description: 'รายการโปรเจกต์ที่ผู้ใช้เห็น พร้อมสถานะ ความคืบหน้า กำหนดส่ง และจำนวนงาน',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['planning', 'in_progress', 'on_hold', 'done', 'cancelled'] } } },
  },
  {
    name: 'get_project',
    description: 'รายละเอียดโปรเจกต์ 1 อัน: ข้อมูลหลัก ทีม งานทั้งหมด (สรุป) สิ่งที่ส่งมอบ และสถานะการปิดโปรเจกต์',
    inputSchema: { type: 'object', properties: { projectId: { type: 'number' } }, required: ['projectId'] },
  },
  {
    name: 'list_tasks',
    description: 'ค้นงาน: กรองตามโปรเจกต์ ผู้รับผิดชอบ (emp-xxx) สถานะ หรือเฉพาะงานเลยกำหนด',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'number' },
        assigneeId: { type: 'string' },
        status: { type: 'string', enum: ['not_started', 'in_progress', 'pending_review', 'completed'] },
        overdue: { type: 'boolean' },
      },
    },
  },
  {
    name: 'workload_summary',
    description: 'ภาระงานคงเหลือต่อคน (แต้มตามขนาดงาน small 1 / medium 3 / large 8 × ส่วนเช็กลิสต์ที่ยังไม่เสร็จ) เทียบค่ากลางทีม',
    inputSchema: { type: 'object', properties: {} },
  },
];

const compactTask = (t) => ({
  id: t.id, projectId: t.projectId, project: t.projectName, title: t.title, status: t.status, size: t.size,
  assigneeId: t.assigneeId, reviewerId: t.reviewerId, dueDate: t.dueDate, blocked: t.blocked?.reason ?? (t.blocked ? '' : null),
  checklist: t.checklist?.length ? `${t.checklist.filter((c) => c.completed).length}/${t.checklist.length}` : null,
});

const HANDLERS = {
  async list_projects({ status }) {
    const projects = await api.get(`/projects${status ? `?status=${encodeURIComponent(status)}` : ''}`);
    return projects.map((p) => ({
      id: p.id, name: p.name, status: p.status, visibility: p.visibility, owner: p.owner, teamLeadId: p.teamLeadId,
      progress: p.progress, dueDate: p.dueDate, totalTasks: p.totalTasks, unfinishedTasks: p.unfinishedTasks,
    }));
  },
  async get_project({ projectId }) {
    const id = Number(projectId);
    const [project, tasks, deliverables] = await Promise.all([
      api.get(`/projects/${id}`), api.get(`/projects/${id}/tasks`), api.get(`/projects/${id}/deliverables`),
    ]);
    return { project, tasks: tasks.map(compactTask), deliverables: deliverables.map((d) => ({ id: d.id, title: d.title, status: d.status, dueDate: d.dueDate })) };
  },
  async list_tasks(args) {
    const q = new URLSearchParams();
    if (args.projectId) q.set('projectId', String(args.projectId));
    if (args.assigneeId) q.set('assigneeId', String(args.assigneeId));
    if (args.status) q.set('status', String(args.status));
    if (args.overdue) q.set('overdue', '1');
    const tasks = await api.get(`/tasks${q.toString() ? `?${q}` : ''}`);
    return tasks.map(compactTask);
  },
  async workload_summary() {
    const [tasks, employees] = await Promise.all([api.get('/tasks'), api.get('/employees')]);
    return workloadSummary(tasks, employees);
  },
};

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const replyError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

const handle = async (msg) => {
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return reply(id, {
      protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: 'mecha-project-management', version: '0.1.0' },
    });
  }
  if (method === 'notifications/initialized' || method?.startsWith('notifications/')) return null;
  if (method === 'ping') return reply(id, {});
  if (method === 'tools/list') return reply(id, { tools: TOOLS });
  if (method === 'tools/call') {
    const handler = HANDLERS[params?.name];
    if (!handler) return replyError(id, -32602, `ไม่รู้จัก tool: ${params?.name}`);
    try {
      const data = await handler(params.arguments || {});
      return reply(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
    } catch (err) {
      // error จาก API (เช่น 404 / token ผิด) ส่งกลับเป็นผลของ tool ให้ Claude อ่านได้ ไม่ใช่ protocol error
      return reply(id, { content: [{ type: 'text', text: `เรียก API ไม่สำเร็จ: ${err.message}` }], isError: true });
    }
  }
  if (id !== undefined) return replyError(id, -32601, `ไม่รองรับ method: ${method}`);
  return null;
};

const rl = readline.createInterface({ input: process.stdin, terminal: false });
const pending = new Set(); // คำขอที่ยังเรียก API อยู่ — stdin ปิดแล้วต้องรอให้ตอบครบก่อนออก
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { replyError(null, -32700, 'JSON ไม่ถูกต้อง'); return; }
  const job = handle(msg).catch((err) => { log(err); if (msg.id !== undefined) replyError(msg.id, -32603, err.message); });
  pending.add(job);
  job.finally(() => pending.delete(job));
});
// ไม่เรียก process.exit — ปล่อยให้ event loop จบเอง (exit ระหว่าง fetch ปิด socket ทำ Node บน Windows assert)
rl.on('close', () => { Promise.allSettled([...pending]).then(() => { process.exitCode = 0; }); });
if (!process.env.PM_API_BASE || !process.env.PM_TOKEN) log('ยังไม่ได้ตั้ง PM_API_BASE / PM_TOKEN — tool จะตอบ error จนกว่าจะตั้งค่า');
