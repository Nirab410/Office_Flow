const express = require('express');
const { ACCESS_COOKIE } = require('./session-cookies');
const { toPublicTask } = require('../tasks/public-task');
const { AppError, ERROR_CODES } = require('../lib/app-error');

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

function createTaskRouter({ tasks } = {}) {
  if (!tasks || typeof tasks.listTasks !== 'function') throw new TypeError('Task listing services are required.');
  const router = express.Router();
  router.get('/tasks', async (req, res) => {
    // No token, actor, role or visibility scope is accepted from query/body/headers.
    // The task service authenticates this cookie and rechecks database access.
    const result = await tasks.listTasks(req.cookies?.[ACCESS_COOKIE], req.query);
    res.json(publicTaskList(result));
  });
  return router;
}

module.exports = { createTaskRouter };
