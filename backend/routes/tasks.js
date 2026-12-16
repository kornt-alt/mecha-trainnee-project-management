// Authenticated task workflow endpoints for assignees and administrators.
'use strict';

const express = require('express');
const { requireLogin, requireAdmin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');
const { createWorkflowService } = require('../services/workflow');
const users = require('../db/users');
const { employeeView } = require('../services/views');

function createTasksRouter(deps = {}) {
  const router = express.Router();
  const loginRequired = deps.requireLogin || requireLogin;
  const adminRequired = deps.requireAdmin || requireAdmin;
  const workflow = deps.workflow || createWorkflowService();
  const userStore = deps.users || users;
  router.use(loginRequired);

  router.get('/mine', wrap(async (req, res) => {
    if (req.user.role !== 'USER') throw new AppError('รายการงานนี้สำหรับพนักงาน', 403);
    res.json(await workflow.listMine(req.user.userid));
  }));

  router.get('/assignees', adminRequired, wrap(async (_req, res) => {
    const employees = await userStore.list({ activeOnly: true });
    res.json(employees
      .filter((employee) => employee.role === 'USER' && Number(employee.is_active) === 1)
      .map((employee) => employeeView(employee, { includeEmail: false })));
  }));

  router.get('/review', adminRequired, wrap(async (_req, res) => {
    res.json(await workflow.listForReview());
  }));

  router.post('/:id/submit', wrap(async (req, res) => {
    if (req.user.role !== 'USER') throw new AppError('การส่งงานนี้สำหรับพนักงาน', 403);
    res.json(await workflow.submitTask({ actorId: req.user.userid, taskId: req.params.id, body: req.body }));
  }));

  router.post('/:id/review', adminRequired, wrap(async (req, res) => {
    res.json(await workflow.reviewTask({ actorId: req.user.userid, taskId: req.params.id, body: req.body }));
  }));

  return router;
}

const router = createTasksRouter();
module.exports = router;
module.exports.createTasksRouter = createTasksRouter;
