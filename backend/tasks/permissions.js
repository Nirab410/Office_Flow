const { AppError, ERROR_CODES } = require('../lib/app-error');

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ROLES = new Set(['admin', 'manager', 'hr', 'employee']);
const STATUSES = new Set(['pending', 'in_progress', 'completed', 'cancelled']);

function forbidden() {
  return new AppError(ERROR_CODES.FORBIDDEN, 'You do not have permission to perform this task action.');
}

/** Internal policies accept only a user from session verification and database task facts. */
function requireActor(actor) {
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)
    || typeof actor.id !== 'string' || actor.id.length !== 36 || !UUID_PATTERN.test(actor.id)) {
    throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in to access tasks.');
  }
  if (actor.active !== true || !ROLES.has(actor.role)) throw forbidden();
}

function requireTask(task) {
  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    throw new AppError(ERROR_CODES.NOT_FOUND, 'Task not found.');
  }
}

function managesTasks(actor) {
  return actor.role === 'admin' || actor.role === 'manager';
}

function isAssigned(actor, task) {
  return Array.isArray(task.assigneeIds) && task.assigneeIds.some(id => (
    typeof id === 'string' && id.toLowerCase() === actor.id.toLowerCase()
  ));
}

function assertCanManageTasks(actor) {
  requireActor(actor);
  if (!managesTasks(actor)) throw forbidden();
}

function assertCanReadTask(actor, task) {
  requireActor(actor);
  requireTask(task);
  if (actor.role === 'employee' && !isAssigned(actor, task)) throw forbidden();
}

/** Role-level gate; assignment and current-status checks still require locked database facts. */
function assertCanRequestTaskStatusChange(actor) {
  requireActor(actor);
  if (actor.role === 'hr') throw forbidden();
}

function assertCanUpdateTaskStatus(actor, task, status) {
  assertCanRequestTaskStatusChange(actor);
  requireTask(task);
  if (!STATUSES.has(status)) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the task details.', { status: 'Choose a valid task status.' });
  }
  if (managesTasks(actor)) return;
  // HR is read-only. Employees can progress/reopen assigned work; cancelling
  // or reopening a cancelled task requires a manager/admin.
  if (actor.role === 'employee' && isAssigned(actor, task)
    && STATUSES.has(task.status) && task.status !== 'cancelled' && status !== 'cancelled') return;
  throw forbidden();
}

/** Apply this scope in the database query before returning/paginating task lists. */
function getTaskReadScope(actor) {
  requireActor(actor);
  return { assigneeUserId: actor.role === 'employee' ? actor.id.toLowerCase() : null };
}

module.exports = { assertCanManageTasks, assertCanReadTask, assertCanRequestTaskStatusChange, assertCanUpdateTaskStatus, getTaskReadScope };
