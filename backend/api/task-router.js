const express = require('express');
const { ACCESS_COOKIE } = require('./session-cookies');
const { toPublicTask } = require('../tasks/public-task');
const { AppError, ERROR_CODES } = require('../lib/app-error');
const { rateLimit } = require('express-rate-limit');
const { requireBrowserJson, LOCAL_FRONTEND_ORIGINS } = require('./browser-requests');

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Task services are temporarily unavailable. Please try again later.', {}, { cause });
}

function publicAssigneeList(result) {
  try {
    const { assignees, pagination } = result ?? {};
    if (!Array.isArray(assignees) || !Number.isInteger(pagination?.limit)
      || pagination.limit < 1 || pagination.limit > 100 || assignees.length > pagination.limit
      || typeof pagination.hasMore !== 'boolean'
      || (pagination.hasMore ? assignees.length !== pagination.limit || pagination.nextAfterId !== assignees.at(-1)?.id
        : pagination.nextAfterId !== null)) throw new Error('Invalid assignee page.');
    return { assignees: assignees.map(person => {
      if (typeof person?.id !== 'string' || !person.id || typeof person.name !== 'string' || !person.name.trim()) {
        throw new Error('Invalid public assignee.');
      }
      return { id: person.id, name: person.name };
    }), pagination: { limit: pagination.limit, hasMore: pagination.hasMore, nextAfterId: pagination.nextAfterId } };
  } catch (cause) { throw unavailable(cause); }
}

function publicTaskList(result) {
  try {
    const { tasks, pagination } = result ?? {};
    if (!Array.isArray(tasks) || !pagination || !Number.isInteger(pagination.limit)
      || pagination.limit < 1 || pagination.limit > 100 || tasks.length > pagination.limit
      || typeof pagination.hasMore !== 'boolean'
      || (pagination.hasMore
        ? tasks.length !== pagination.limit || pagination.nextBeforeId !== tasks.at(-1)?.id
        : pagination.nextBeforeId !== null)) throw new TypeError('Invalid task page.');
    return {
      tasks: tasks.map(toPublicTask),
      pagination: { limit: pagination.limit, hasMore: pagination.hasMore, nextBeforeId: pagination.nextBeforeId },
    };
  } catch (cause) {
    throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Task services are temporarily unavailable. Please try again later.', {}, { cause });
  }
}

function publicTaskResult(result) {
  try { return { task: toPublicTask(result?.task) }; }
  catch (cause) { throw unavailable(cause); }
}

function createTaskRouter({ tasks, allowedOrigins = LOCAL_FRONTEND_ORIGINS, createLimit = 30, statusLimit = 60, editLimit = 30, deleteLimit = 30 } = {}) {
  if (!tasks || ['listTasks', 'getTask', 'listTaskAssignees', 'createTask', 'updateTaskStatus', 'updateTask', 'deleteTask'].some(method => typeof tasks[method] !== 'function')) {
    throw new TypeError('All task services are required.');
  }
  if (!Number.isInteger(createLimit) || createLimit < 1) throw new TypeError('A positive task creation limit is required.');
  if (!Number.isInteger(statusLimit) || statusLimit < 1) throw new TypeError('A positive task status limit is required.');
  if (!Number.isInteger(editLimit) || editLimit < 1) throw new TypeError('A positive task editing limit is required.');
  if (!Number.isInteger(deleteLimit) || deleteLimit < 1) throw new TypeError('A positive task deletion limit is required.');
  const browserJson = requireBrowserJson(allowedOrigins);
  const limiter = rateLimit({ limit: createLimit, windowMs: 15 * 60 * 1000, standardHeaders: true, legacyHeaders: false,
    handler(_req, _res, next) {
      next(new AppError(ERROR_CODES.RATE_LIMITED, 'Too many task creation attempts. Please try again later.'));
    },
  });
  const statusLimiter = rateLimit({ limit: statusLimit, windowMs: 15 * 60 * 1000, standardHeaders: true, legacyHeaders: false,
    handler(_req, _res, next) {
      next(new AppError(ERROR_CODES.RATE_LIMITED, 'Too many task status attempts. Please try again later.'));
    },
  });
  const editLimiter = rateLimit({ limit: editLimit, windowMs: 15 * 60 * 1000, standardHeaders: true, legacyHeaders: false,
    handler(_req, _res, next) {
      next(new AppError(ERROR_CODES.RATE_LIMITED, 'Too many task editing attempts. Please try again later.'));
    },
  });
  const deleteLimiter = rateLimit({ limit: deleteLimit, windowMs: 15 * 60 * 1000, standardHeaders: true, legacyHeaders: false,
    handler(_req, _res, next) {
      next(new AppError(ERROR_CODES.RATE_LIMITED, 'Too many task deletion attempts. Please try again later.'));
    },
  });
  const router = express.Router();
  router.get('/tasks/assignees', async (req, res) => {
    res.json(publicAssigneeList(await tasks.listTaskAssignees(req.cookies?.[ACCESS_COOKIE], req.query)));
  });
  router.post('/tasks', browserJson, limiter, async (req, res) => {
    const result = await tasks.createTask(req.cookies?.[ACCESS_COOKIE], req.body);
    res.status(201).json(publicTaskResult(result));
  });
  router.patch('/tasks/:taskId/status', browserJson, statusLimiter, async (req, res) => {
    const result = await tasks.updateTaskStatus(req.cookies?.[ACCESS_COOKIE], req.params.taskId, req.body);
    res.json(publicTaskResult(result));
  });
  router.patch('/tasks/:taskId', browserJson, editLimiter, async (req, res) => {
    const result = await tasks.updateTask(req.cookies?.[ACCESS_COOKIE], req.params.taskId, req.body);
    res.json(publicTaskResult(result));
  });
  router.delete('/tasks/:taskId', browserJson, deleteLimiter, async (req, res) => {
    // The path and verified cookie determine the task/actor; body fields are ignored.
    const result = await tasks.deleteTask(req.cookies?.[ACCESS_COOKIE], req.params.taskId);
    if (!Number.isInteger(result?.taskId) || result.taskId < 1 || result.taskId > 2147483647
      || String(result.taskId) !== req.params.taskId) throw unavailable(new Error('Invalid deletion result.'));
    res.json({ message: 'Task deleted.', taskId: result.taskId });
  });
  router.get('/tasks/:taskId', async (req, res) => {
    res.json(publicTaskResult(await tasks.getTask(req.cookies?.[ACCESS_COOKIE], req.params.taskId)));
  });
  router.get('/tasks', async (req, res) => {
    // No token, actor, role or visibility scope is accepted from query/body/headers.
    // The task service authenticates this cookie and rechecks database access.
    const result = await tasks.listTasks(req.cookies?.[ACCESS_COOKIE], req.query);
    res.json(publicTaskList(result));
  });
  return router;
}

module.exports = { createTaskRouter };
