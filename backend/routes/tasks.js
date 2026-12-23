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
// Authenticated task workflow endpoints for assignees and administrators.
'use strict';

const express = require('express');
const { requireLogin, requireAdmin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');
const { createWorkflowService } = require('../services/workflow');
const users = require('../db/users');
const { employeeView } = require('../services/views');
const { randomUUID } = require('node:crypto');

function createTasksRouter(deps = {}) {
  const router = express.Router();
  const loginRequired = deps.requireLogin || requireLogin;
  const adminRequired = deps.requireAdmin || requireAdmin;
  const workflow = deps.workflow || createWorkflowService();
  const userStore = deps.users || users;
  const logger = deps.logger || console;
  const now = deps.now || Date.now;
  const logReview = (event, fields) => {
    try { logger.info(JSON.stringify({ component: 'task-review', event, ...fields })); } catch { /* diagnostics must not affect requests */ }
  };
  const reviewFailure = (req, error) => {
    req.reviewFailureLogged = true;
    logReview('task_review_request_failed', { correlationId: req.correlationId, taskId: req.params.id, elapsedMs: Math.max(0, now() - req.reviewStartedAt), status: error.status || 500, errorCategory: `http_${error.status || 500}` });
  };
  const reviewCorrelation = (req, res, next) => {
    const supplied = req.get('X-Correlation-ID') || '';
    req.correlationId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(supplied) ? supplied : randomUUID();
    req.reviewStartedAt = now();
    res.set('X-Correlation-ID', req.correlationId);
    next();
  };
  router.post('/:id/review', reviewCorrelation, (req, res, next) => {
    logReview('task_review_request_received', { correlationId: req.correlationId, taskId: req.params.id, elapsedMs: 0 });
    const authStartedAt = now();
    return adminRequired(req, res, (error) => {
      logReview('task_review_auth_completed', { correlationId: req.correlationId, taskId: req.params.id, elapsedMs: Math.max(0, now() - authStartedAt), status: error ? error.status || 500 : 200 });
      if (error) { reviewFailure(req, error); return next(error); }
      next();
    });
  }, wrap(async (req, res) => {
    const taskId = req.params.id;
    const startedAt = now();
    logReview('task_review_service_started', { correlationId: req.correlationId, taskId, elapsedMs: Math.max(0, startedAt - req.reviewStartedAt) });
    try {
      const result = await workflow.reviewTask({ actorId: req.user.userid, taskId, body: req.body, onTransactionStage: (stage) => logReview(`task_review_${stage}`, { correlationId: req.correlationId, taskId, elapsedMs: Math.max(0, now() - startedAt) }) });
      res.once('finish', () => logReview('task_review_response_completed', { correlationId: req.correlationId, taskId, elapsedMs: Math.max(0, now() - req.reviewStartedAt), status: res.statusCode }));
      res.json(result);
    } catch (error) {
      reviewFailure(req, error);
      throw error;
    }
  }));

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

  return router;
}

const router = createTasksRouter();
module.exports = router;
module.exports.createTasksRouter = createTasksRouter;
