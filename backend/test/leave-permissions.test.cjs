const assert = require('node:assert/strict');
const { test } = require('node:test');
const { assertCanApplyForLeave, assertCanReadLeave, assertCanReviewLeaves, assertCanReviewLeave, getLeaveReadScope } = require('../leave/permissions');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER_ID = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const actor = (role, extra = {}) => ({ id: ID, active: true, role, ...extra });
const request = { id: 41, employeeUserId: OTHER_ID, status: 'pending' };
const hasCode = code => error => error instanceof AppError && error.code === code;

test('every active supported role can apply for their own leave', () => {
  for (const role of ['employee', 'manager', 'hr', 'admin']) assertCanApplyForLeave(actor(role));
});

test('employees see only requests owned by their verified user UUID', () => {
  const user = actor('employee', { id: ID.toUpperCase() });
  assertCanReadLeave(user, { ...request, employeeUserId: ID });
  assert.deepEqual(getLeaveReadScope(user), { employeeUserId: ID });
  assert.throws(() => assertCanReadLeave(user, request), hasCode(ERROR_CODES.FORBIDDEN));
  assert.throws(() => assertCanReadLeave(user, { employeeId: ID, employeeName: 'Employee', status: 'pending' }), hasCode(ERROR_CODES.FORBIDDEN));
});

test('managers, HR and admins can read workspace requests and review another user’s pending request', () => {
  for (const role of ['manager', 'hr', 'admin']) {
    const user = actor(role);
    assertCanReadLeave(user, request);
    assertCanReadLeave(user, { ...request, employeeUserId: ID });
    assertCanReviewLeaves(user);
    assertCanReviewLeave(user, request);
    assert.deepEqual(getLeaveReadScope(user), { employeeUserId: null });
  }
});

test('self-review is denied for every reviewer role, including after a role change or UUID case change', () => {
  for (const role of ['manager', 'hr', 'admin']) {
    assert.throws(() => assertCanReviewLeave(actor(role), { ...request, employeeUserId: ID.toUpperCase() }), hasCode(ERROR_CODES.FORBIDDEN));
  }
});

test('employees cannot review requests, including their own, or gain access from editable metadata', () => {
  const user = actor('employee', { user_metadata: { role: 'admin' } });
  assert.throws(() => assertCanReviewLeaves(user), hasCode(ERROR_CODES.FORBIDDEN));
  assert.throws(() => assertCanReviewLeave(user, { ...request, reviewerRole: 'admin' }), hasCode(ERROR_CODES.FORBIDDEN));
  assert.throws(() => assertCanReviewLeave(user, { ...request, employeeUserId: ID }), hasCode(ERROR_CODES.FORBIDDEN));
});

test('already approved, rejected, cancelled and malformed statuses cannot be reviewed again', () => {
  for (const status of ['approved', 'rejected', 'cancelled', 'Pending', null, undefined]) {
    assert.throws(() => assertCanReviewLeave(actor('manager'), { ...request, status }), hasCode(ERROR_CODES.CONFLICT));
  }
});

test('missing requests and invalid owner identities fail explicitly', () => {
  for (const missing of [undefined, null, []]) {
    assert.throws(() => assertCanReadLeave(actor('employee'), missing), hasCode(ERROR_CODES.NOT_FOUND));
    assert.throws(() => assertCanReviewLeave(actor('hr'), missing), hasCode(ERROR_CODES.NOT_FOUND));
  }
  for (const employeeUserId of [undefined, null, 17, 'employee-1', `${OTHER_ID}\n`]) {
    assert.throws(() => assertCanReviewLeave(actor('admin'), { ...request, employeeUserId }), hasCode(ERROR_CODES.FORBIDDEN));
  }
});

test('every policy denies missing identities, disabled accounts and unsupported roles', () => {
  for (const [user, code] of [[null, ERROR_CODES.UNAUTHENTICATED], [{}, ERROR_CODES.UNAUTHENTICATED],
    [actor('admin', { id: 'admin-1' }), ERROR_CODES.UNAUTHENTICATED],
    [actor('manager', { active: false }), ERROR_CODES.FORBIDDEN], [actor('hr', { active: null }), ERROR_CODES.FORBIDDEN],
    [actor('Owner'), ERROR_CODES.FORBIDDEN], [actor('toString'), ERROR_CODES.FORBIDDEN]]) {
    for (const check of [() => assertCanApplyForLeave(user), () => assertCanReadLeave(user, request),
      () => assertCanReviewLeaves(user), () => assertCanReviewLeave(user, request), () => getLeaveReadScope(user)]) {
      assert.throws(check, hasCode(code));
    }
  }
});

test('role and account-state changes alter access on subsequent policy checks', () => {
  const user = actor('manager');
  assertCanReviewLeave(user, request);
  user.role = 'employee';
  assert.throws(() => assertCanReviewLeave(user, request), hasCode(ERROR_CODES.FORBIDDEN));
  user.active = false;
  assert.throws(() => assertCanApplyForLeave(user), hasCode(ERROR_CODES.FORBIDDEN));
});
