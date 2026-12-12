const assert = require('node:assert/strict');
const { test } = require('node:test');
const { assertCanManageTasks, assertCanReadTask, assertCanUpdateTaskStatus, getTaskReadScope } = require('../tasks/permissions');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER_ID = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const actor = (role, overrides = {}) => ({ id: ID, role, active: true, ...overrides });
const task = { id: 1, status: 'pending', assigneeIds: [ID] };
const hasCode = code => error => error instanceof AppError && error.code === code;

test('managers and admins can manage, read and change task status across the workspace', () => {
  for (const role of ['admin', 'manager']) {
    const user = actor(role);
    assertCanManageTasks(user);
    assertCanReadTask(user, { ...task, assigneeIds: [OTHER_ID] });
    for (const status of ['pending', 'in_progress', 'completed', 'cancelled']) {
      assertCanUpdateTaskStatus(user, { ...task, assigneeIds: [OTHER_ID] }, status);
    }
    assert.deepEqual(getTaskReadScope(user), { assigneeUserId: null });
  }
});

test('HR can read workspace tasks but cannot mutate tasks even when assigned to one', () => {
  const user = actor('hr');
  assertCanReadTask(user, task);
  assertCanReadTask(user, { ...task, assigneeIds: [OTHER_ID] });
  assert.deepEqual(getTaskReadScope(user), { assigneeUserId: null });
  assert.throws(() => assertCanManageTasks(user), hasCode(ERROR_CODES.FORBIDDEN));
  assert.throws(() => assertCanUpdateTaskStatus(user, task, 'completed'), hasCode(ERROR_CODES.FORBIDDEN));
});

test('employees can read and progress assigned tasks, including a task with multiple assignees', () => {
  const user = actor('employee', { id: ID.toUpperCase(), user_metadata: { role: 'admin' } });
  const assigned = { ...task, assigneeIds: [OTHER_ID, ID] };
  assertCanReadTask(user, assigned);
  for (const status of ['pending', 'in_progress', 'completed']) assertCanUpdateTaskStatus(user, assigned, status);
  assert.deepEqual(getTaskReadScope(user), { assigneeUserId: ID });
  assert.throws(() => assertCanManageTasks(user), hasCode(ERROR_CODES.FORBIDDEN));
});

test('employees cannot access other assignments or use forged display/creator fields as ownership', () => {
  const user = actor('employee');
  for (const assigneeIds of [[OTHER_ID], [], undefined, ID, { id: ID }]) {
    const unassigned = { ...task, assigneeIds, createdBy: ID, assigneeId: ID, assigneeName: 'Employee' };
    assert.throws(() => assertCanReadTask(user, unassigned), hasCode(ERROR_CODES.FORBIDDEN));
    assert.throws(() => assertCanUpdateTaskStatus(user, unassigned, 'completed'), hasCode(ERROR_CODES.FORBIDDEN));
  }
});

test('employees cannot cancel work or reopen a cancelled task; managers can reopen it', () => {
  assert.throws(() => assertCanUpdateTaskStatus(actor('employee'), task, 'cancelled'), hasCode(ERROR_CODES.FORBIDDEN));
  assert.throws(() => assertCanUpdateTaskStatus(actor('employee'), { ...task, status: 'cancelled' }, 'pending'), hasCode(ERROR_CODES.FORBIDDEN));
  assertCanUpdateTaskStatus(actor('manager'), { ...task, status: 'cancelled' }, 'pending');
});

test('missing or malformed authenticated identities are rejected by every policy', () => {
  for (const user of [undefined, null, {}, [], actor('employee', { id: 'employee-1' }), actor('admin', { id: `${ID}\n` })]) {
    for (const check of [() => assertCanManageTasks(user), () => assertCanReadTask(user, task),
      () => assertCanUpdateTaskStatus(user, task, 'completed'), () => getTaskReadScope(user)]) {
      assert.throws(check, hasCode(ERROR_CODES.UNAUTHENTICATED));
    }
  }
});

test('disabled accounts and unsupported roles are denied before task access', () => {
  for (const user of [actor('admin', { active: false }), actor('manager', { active: null }),
    actor('employee', { active: 'true' }), actor('Owner'), actor('toString'), actor('Admin')]) {
    for (const check of [() => assertCanManageTasks(user), () => assertCanReadTask(user, task),
      () => assertCanUpdateTaskStatus(user, task, 'completed'), () => getTaskReadScope(user)]) {
      assert.throws(check, hasCode(ERROR_CODES.FORBIDDEN));
    }
  }
});

test('missing tasks and unsupported status values fail explicitly', () => {
  for (const missingTask of [undefined, null, []]) {
    assert.throws(() => assertCanReadTask(actor('admin'), missingTask), hasCode(ERROR_CODES.NOT_FOUND));
    assert.throws(() => assertCanUpdateTaskStatus(actor('employee'), missingTask, 'completed'), hasCode(ERROR_CODES.NOT_FOUND));
  }
  assert.throws(() => assertCanUpdateTaskStatus(actor('admin'), task, 'Done'), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.throws(() => assertCanUpdateTaskStatus(actor('employee'), { ...task, status: null }, 'completed'), hasCode(ERROR_CODES.FORBIDDEN));
});

test('role changes and deactivation change policy results immediately', () => {
  const user = actor('manager');
  assertCanManageTasks(user);
  user.role = 'employee';
  assert.throws(() => assertCanManageTasks(user), hasCode(ERROR_CODES.FORBIDDEN));
  assertCanUpdateTaskStatus(user, task, 'completed');
  user.active = false;
  assert.throws(() => assertCanReadTask(user, task), hasCode(ERROR_CODES.FORBIDDEN));
});
