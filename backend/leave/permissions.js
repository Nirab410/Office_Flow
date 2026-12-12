const { AppError, ERROR_CODES } = require('../lib/app-error');

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ROLES = new Set(['admin', 'manager', 'hr', 'employee']);

function isUserId(value) {
  return typeof value === 'string' && value.length === 36 && UUID_PATTERN.test(value);
}

function forbidden() {
  return new AppError(ERROR_CODES.FORBIDDEN, 'You do not have permission to perform this leave action.');
}

/** Internal policies require a verified server user, never a request-body/demo identity. */
function requireActor(actor) {
  if (!actor || typeof actor !== 'object' || Array.isArray(actor) || !isUserId(actor.id)) {
    throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in to access leave requests.');
  }
  if (actor.active !== true || !ROLES.has(actor.role)) throw forbidden();
}

function requireRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new AppError(ERROR_CODES.NOT_FOUND, 'Leave request not found.');
  }
}

function ownsRequest(actor, request) {
  return isUserId(request.employeeUserId) && request.employeeUserId.toLowerCase() === actor.id.toLowerCase();
}

function assertCanApplyForLeave(actor) {
  requireActor(actor);
}

function assertCanReadLeave(actor, request) {
  requireActor(actor);
  requireRequest(request);
  if (actor.role === 'employee' && !ownsRequest(actor, request)) throw forbidden();
}

function assertCanReviewLeaves(actor) {
  requireActor(actor);
  if (actor.role === 'employee') throw forbidden();
}

/** Ownership/status facts must be loaded and locked by the future database service. */
function assertCanReviewLeave(actor, request) {
  assertCanReviewLeaves(actor);
  requireRequest(request);
  if (!isUserId(request.employeeUserId) || ownsRequest(actor, request)) throw forbidden();
  if (request.status !== 'pending') {
    throw new AppError(ERROR_CODES.CONFLICT, 'Only pending leave requests can be reviewed.');
  }
}

function getLeaveReadScope(actor) {
  requireActor(actor);
  return { employeeUserId: actor.role === 'employee' ? actor.id.toLowerCase() : null };
}

module.exports = { assertCanApplyForLeave, assertCanReadLeave, assertCanReviewLeaves, assertCanReviewLeave, getLeaveReadScope };
