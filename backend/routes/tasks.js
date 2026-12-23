// Global task reads scoped by the existing visible-project policy.
'use strict';
const express = require('express');
const projects = require('../db/projects');
const tasks = require('../db/tasks');
const taskService = require('../services/tasks');
const { optionalLogin } = require('../middleware/auth');
const { wrap } = require('../middleware/errorHandler');
const router = express.Router();
router.get('/', optionalLogin, wrap(async (req,res) => {
  const visible = await projects.listVisible(req.user);
  const rows = await tasks.listByProjects(visible.map((p) => p.id), { status: req.query.status, assigneeId: req.query.assigneeId, search: req.query.search });
  const checklist = taskService.groupChecklist(await tasks.listChecklistByTaskIds(rows.map((t) => t.id)));
  res.json(rows.map((t) => taskService.view(t, checklist)));
}));
module.exports = router;
