const { AppError, ERROR_CODES } = require('../lib/app-error');
const { toPublicUser } = require('../auth/public-user');
const { validateLeaveApplicationInput, validateLeaveReviewInput, validateLeaveRequestId,
  validateLeaveListInput, validateLeaveBalanceInput } = require('./validation');
const { assertCanApplyForLeave, assertCanReadLeave, assertCanReviewLeaves, assertCanReviewLeave, getLeaveReadScope } = require('./permissions');
const { splitDaysByYear } = require('./calendar');
const { toPublicLeave } = require('./public-leave');
const { toPublicBalances } = require('./public-balances');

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

  async function reviewLeave(accessToken, leaveId, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanReviewLeaves(verified?.user);
      const requestId = validateLeaveRequestId(leaveId);
      const { status } = validateLeaveReviewInput(input);
      return await leaves.withTransaction(async store => {
        const profile = await store.lockUserProfile(verified.user.id);
        const actor = toPublicUser(profile, { id: verified.user.id, email: verified.user.email });
        assertCanReviewLeaves(actor);
        const employeeId = await store.findRequestEmployeeId(requestId);
        if (employeeId === null) throw new AppError(ERROR_CODES.NOT_FOUND, 'Leave request not found.');
        if (!Number.isInteger(employeeId) || employeeId < 1) throw new Error('Invalid leave owner record.');
        const owner = await store.lockEmployeeById(employeeId);
        const request = await store.lockRequest(requestId);
        if (!owner || !request) throw new AppError(ERROR_CODES.NOT_FOUND, 'Leave request not found.');
        // A concurrent external reassignment must not bypass the employee mutex we acquired.
        if (owner.id !== employeeId || request.employeeId !== employeeId) {
          throw new AppError(ERROR_CODES.CONFLICT, 'Leave ownership changed. Please refresh and try again.');
        }
        assertCanReviewLeave(actor, { ...request, employeeUserId: owner.userId });
        if (request.id !== requestId || typeof owner.name !== 'string' || !owner.name.trim()) {
          throw new Error('Invalid stored leave identity.');
        }
        const type = await store.lockLeaveTypeById(request.leaveTypeId);
        if (!type || type.id !== request.leaveTypeId || !Number.isInteger(type.id) || type.id < 1
          || typeof type.name !== 'string' || !type.name.trim()
          || !Number.isInteger(type.defaultDays) || type.defaultDays < 0) throw new Error('Invalid leave type configuration.');
        // Review may happen after the application dates have passed. Use the stored range.
        const perYear = splitDaysByYear(request.startDate, request.endDate);
        if (status === 'approved') {
          if (await store.hasOverlappingLeave({ employeeId, startDate: request.startDate,
            endDate: request.endDate, excludeRequestId: requestId })) {
            throw new AppError(ERROR_CODES.CONFLICT, 'This request overlaps an existing pending or approved leave.');
          }
          if (type.name !== 'Unpaid Leave') {
            for (const { year, days } of perYear) {
              requireAllowance(await store.checkYearAllowance({ employeeId, leaveTypeId: type.id,
                year, defaultDays: type.defaultDays, requestedDays: days }), year, type.name);
            }
          }
        }
        const reviewed = await store.reviewRequest({ requestId, employeeId, status, reviewerId: actor.id });
        if (!reviewed || reviewed.id !== requestId || reviewed.employeeId !== employeeId
          || reviewed.leaveTypeId !== type.id || reviewed.startDate !== request.startDate
          || reviewed.endDate !== request.endDate || reviewed.reason !== request.reason
          || reviewed.status !== status || reviewed.reviewedBy !== actor.id
          || !(reviewed.reviewedAt instanceof Date) || !Number.isFinite(reviewed.reviewedAt.getTime())) {
          throw new Error('The reviewed leave request is inconsistent.');
        }
        if (status === 'approved' && type.name !== 'Unpaid Leave') {
          for (const { year } of perYear) {
            await store.synchronizeYearBalance({ employeeId, leaveTypeId: type.id, year, defaultDays: type.defaultDays });
          }
        }
        return { leave: toPublicLeave({ ...reviewed, employeeUserId: owner.userId,
          employeeName: owner.name, type: type.name }) };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function lockCurrentActor(store, user) {
    return toPublicUser(await store.lockUserProfile(user.id), { id: user.id, email: user.email });
  }

  function visibleLeave(actor, record) {
    assertCanReadLeave(actor, record);
    return toPublicLeave(record);
  }

  async function listLeaves(accessToken, input = {}) {
    try {
      const verified = await sessions.verifySession(accessToken);
      getLeaveReadScope(verified?.user);
      const filters = validateLeaveListInput(input);
      return await leaves.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        const records = await store.listVisibleLeaves({ scope: getLeaveReadScope(actor), filters });
        if (!Array.isArray(records) || records.length > filters.limit + 1) throw new Error('Invalid leave request page.');
        // The extra row must also be authorized: pagination cannot reveal another employee's request.
        const visible = records.map(record => visibleLeave(actor, record));
        if (visible.some((record, index) => (index > 0 && record.id >= visible[index - 1].id)
          || (filters.beforeId !== null && record.id >= filters.beforeId))) throw new Error('Invalid leave request order.');
        const page = visible.slice(0, filters.limit);
        const hasMore = visible.length > filters.limit;
        return { leaves: page, pagination: { limit: filters.limit, hasMore,
          nextBeforeId: hasMore ? page[page.length - 1].id : null } };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function getLeave(accessToken, leaveId) {
    try {
      const verified = await sessions.verifySession(accessToken);
      getLeaveReadScope(verified?.user);
      const requestId = validateLeaveRequestId(leaveId);
      return await leaves.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        const record = await store.findVisibleLeave({ requestId, scope: getLeaveReadScope(actor) });
        if (!record) throw new AppError(ERROR_CODES.NOT_FOUND, 'Leave request not found.');
        try {
          const leave = visibleLeave(actor, record);
          if (leave.id !== requestId) throw new Error('Invalid leave request lookup.');
          return { leave };
        } catch (error) {
          if (error instanceof AppError && error.code === ERROR_CODES.FORBIDDEN) {
            throw new AppError(ERROR_CODES.NOT_FOUND, 'Leave request not found.');
          }
          throw error;
        }
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function getMyLeaveBalances(accessToken, input = {}) {
    try {
      const verified = await sessions.verifySession(accessToken);
      getLeaveReadScope(verified?.user);
      const { year } = validateLeaveBalanceInput(input, { now: now() });
      return await leaves.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        getLeaveReadScope(actor);
        const record = await store.findOwnBalances({ userId: actor.id, year });
        if (!record) throw new AppError(ERROR_CODES.FORBIDDEN, 'An employee record is required to view leave balances.');
        return toPublicBalances(record, { userId: actor.id, year });
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  return { submitLeave, reviewLeave, listLeaves, getLeave, getMyLeaveBalances };
}

module.exports = { createLeaveService };
