const { AppError, ERROR_CODES } = require('../lib/app-error');
const { toPublicUser } = require('../auth/public-user');
const { validateLeaveApplicationInput } = require('./validation');
const { assertCanApplyForLeave } = require('./permissions');
const { splitDaysByYear } = require('./calendar');
const { toPublicLeave } = require('./public-leave');

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE,
    'Leave services are temporarily unavailable. Please try again later.', {}, { cause });
}

function requireActiveEmployee(employee, userId) {
  if (!employee || employee.userId !== userId || !Number.isInteger(employee.id) || employee.id < 1
    || employee.employmentStatus !== 'active') {
    throw new AppError(ERROR_CODES.FORBIDDEN, 'An active employee record is required to apply for leave.');
  }
}

/** Use PostgreSQL numeric arithmetic for quota comparisons; JavaScript checks only result validity. */
function requireAllowance(result, year, type) {
  const total = result?.totalDays;
  if (typeof total !== 'string' || total.trim() !== total || !/^\d+(?:\.\d+)?$/.test(total)
    || !Number.isFinite(Number(total)) || typeof result.allowed !== 'boolean') {
    throw new Error('The database returned an invalid leave allowance.');
  }
  if (!result.allowed) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the leave details.', {
      endDate: `Request exceeds the available ${type} balance for ${year}.`,
    });
  }
}

function createLeaveService({ sessions, leaves, now = Date.now } = {}) {
  if (!sessions || typeof sessions.verifySession !== 'function'
    || !leaves || typeof leaves.withTransaction !== 'function' || typeof now !== 'function') {
    throw new TypeError('Leave services require session verification, a leave repository and a clock.');
  }

  async function submitLeave(accessToken, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanApplyForLeave(verified?.user);
      const values = validateLeaveApplicationInput(input, { now: now() });
      const perYear = splitDaysByYear(values.startDate, values.endDate);
      return await leaves.withTransaction(async store => {
        const profile = await store.lockUserProfile(verified.user.id);
        const actor = toPublicUser(profile, { id: verified.user.id, email: verified.user.email });
        assertCanApplyForLeave(actor);
        const employee = await store.lockEmployee(actor.id);
        requireActiveEmployee(employee, actor.id);
        const type = await store.lockLeaveType(values.type);
        if (!type) throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the leave details.', { type: 'Choose an available leave type.' });
        if (!Number.isInteger(type.id) || type.id < 1 || type.name !== values.type
          || !Number.isInteger(type.defaultDays) || type.defaultDays < 0) throw new Error('Invalid leave type configuration.');
        // Employee/type locks may have waited across office midnight.
        validateLeaveApplicationInput(values, { now: now() });
        if (await store.hasOverlappingLeave({ employeeId: employee.id, ...values })) {
          throw new AppError(ERROR_CODES.CONFLICT, 'This request overlaps an existing pending or approved leave.', {
            endDate: 'This request overlaps an existing pending or approved leave.',
          });
        }
        // A zero default does not imply unlimited leave. Only the explicit Unpaid Leave type is exempt.
        if (type.name !== 'Unpaid Leave') {
          for (const { year, days } of perYear) {
            const allowance = await store.checkYearAllowance({ employeeId: employee.id, leaveTypeId: type.id,
              year, defaultDays: type.defaultDays, requestedDays: days });
            requireAllowance(allowance, year, type.name);
          }
        }
        const created = await store.insertRequest({ employeeId: employee.id, leaveTypeId: type.id, ...values });
        if (created.employeeId !== employee.id || created.leaveTypeId !== type.id
          || created.startDate !== values.startDate || created.endDate !== values.endDate
          || created.reason !== values.reason || created.status !== 'pending'
          || created.reviewedBy !== null || created.reviewedAt !== null) {
          throw new Error('The inserted leave request is inconsistent.');
        }
        return { leave: toPublicLeave({ ...created, employeeUserId: actor.id, employeeName: actor.name, type: type.name }) };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  return { submitLeave };
}

module.exports = { createLeaveService };
