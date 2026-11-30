// backend/routes/integrations.js — เชื่อมระบบภายนอก: webhook จาก git (push → ความคิดเห็นในงาน) · ดู repo ที่ผูกกับโปรเจกต์
//
// mount ที่ `${API}/integrations` · คู่มือตั้งค่า: docs/integrations/git-webhook.md
// POST /git/webhook ไม่ใช้ login — ยืนยันตัวตนด้วยลายเซ็น (GIT_WEBHOOK_SECRET) แทน · ผูก repo ด้วย npm run repo:link
// ⚠️ ไม่เปลี่ยนสถานะงานจาก commit (ยัง) — บันทึกเป็นความคิดเห็น source=git + activity เท่านั้น ให้คนตัดสินเอง
'use strict';

const express = require('express');
const env = require('../config/env');
const { withTx, query } = require('../db/pool');
const tasks = require('../db/tasks');
const projects = require('../db/projects');
const activity = require('../db/activity');
const git = require('../services/gitWebhook');
const { requireLogin } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();

const webhookLimiter = rateLimit({ name: 'git-webhook', limit: 120, windowMs: 60 * 1000, message: 'webhook ถี่เกินไป' });

router.post('/git/webhook', webhookLimiter, wrap(async (req, res) => {
  if (!env.GIT_WEBHOOK_SECRET) throw new AppError('ยังไม่ได้ตั้งค่า GIT_WEBHOOK_SECRET บน server', 503);
  const provider = git.detectProvider(req.headers);
  if (!git.verify(provider, req.headers, req.rawBody, env.GIT_WEBHOOK_SECRET)) throw new AppError('ลายเซ็น webhook ไม่ถูกต้อง', 401);
  const event = git.eventOf(provider, req.headers, req.body);
  if (event !== 'push') { res.json({ ok: true, ignored: event || 'unknown' }); return; }

  const { repoFullName, commits } = git.normalizePush(provider, req.body);
  const [repos] = await query('SELECT project_id FROM project_repos WHERE provider = ? AND repo_full_name = ?', [provider, repoFullName]);
  if (!repos.length) { res.status(202).json({ ok: true, linked: 0, reason: 'repo นี้ยังไม่ได้ผูกกับโปรเจกต์' }); return; }
  const projectIds = new Set(repos.map((r) => Number(r.project_id)));

  let linked = 0;
  for (const commit of commits) {
    for (const taskId of git.extractTaskIds(commit.message)) {
      const done = await withTx(async (conn) => {
        const [[task]] = await conn.query('SELECT id, project_id, title FROM tasks WHERE id = ?', [taskId]);
        // งานต้องอยู่ในโปรเจกต์ที่ผูก repo นี้ — กัน repo หนึ่งเขียนใส่งานของโปรเจกต์อื่น
        if (!task || !projectIds.has(Number(task.project_id))) return false;
        const [ins] = await conn.query('INSERT IGNORE INTO git_commit_links (sha, task_id) VALUES (?, ?)', [commit.sha, task.id]);
        if (!ins.affectedRows) return false; // commit นี้บันทึกไปแล้ว (push ซ้ำ / หลาย branch)
        await tasks.insertComment(conn, { taskId: task.id, actorId: null, text: git.commentText(commit), source: 'git' });
        await activity.record(conn, {
          projectId: task.project_id, taskId: task.id, actorId: null, type: 'task_commit_linked',
          description: `commit ${commit.sha.slice(0, 7)} อ้างถึงงาน “${task.title}”`, sha: commit.sha, provider,
        });
        return true;
      });
      if (done) linked += 1;
    }
  }
  res.json({ ok: true, linked });
}));

// GET /integrations/projects/:id/repos — repo ที่ผูกกับโปรเจกต์ (ผู้ที่เห็นโปรเจกต์)
router.get('/projects/:id/repos', requireLogin, wrap(async (req, res) => {
  const project = await projects.findVisibleById(req.user, Number(req.params.id) || 0);
  if (!project) throw new AppError('ไม่พบโปรเจกต์', 404);
  const [rows] = await query('SELECT id, provider, repo_full_name, created_at FROM project_repos WHERE project_id = ? ORDER BY id', [project.id]);
  res.json(rows.map((r) => ({ id: r.id, provider: r.provider, repo: r.repo_full_name, createdAt: r.created_at })));
}));

module.exports = router;
