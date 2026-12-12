const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createTaskRepository } = require('../repositories/tasks');
const { createTaskService } = require('../tasks/service');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const MANAGER = 'df350f34-70d2-438c-85fa-212c53b6039a';
const EMPLOYEE = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const user = { id: MANAGER, role: 'manager', active: true, email: 'manager@example.com' };
const profile = { id: MANAGER, role: 'Manager', active: true, name: 'Manager' };
const hasCode = code => error => error instanceof AppError && error.code === code;
function task(id) {
  return { id, title: `Task ${id}`, description: 'Office work', createdBy: MANAGER, priority: 'medium',
    status: 'in_progress', startDate: null, dueDate: '2026-12-20' };
}

/** Models transaction rollback and the FK cascades inspected in the real schema. */
function fixture({ actor = user, currentProfile = profile, missing = false, status = 'in_progress', sessionError,
  failures = {}, zeroDelete = false, residualTask = false, usersByToken, profilesById,
  onLockAttempt, afterTaskLock } = {}) {
  const state = {
    tasks: missing ? [task(42)] : [{ ...task(41), status }, task(42)],
    assignments: [{ id: 11, taskId: 41, userId: EMPLOYEE }, { id: 12, taskId: 42, userId: EMPLOYEE }],
    comments: [{ id: 1, taskId: 41, text: 'private task comment' }, { id: 2, taskId: 42, text: 'Other task' }],
  };
  const original = structuredClone(state);
  const calls = { events: [], queries: [], releases: [], tokens: [] };
  let tail = Promise.resolve();
  async function acquire() {
    const previous = tail;
    let unlock;
    tail = new Promise(resolve => { unlock = resolve; });
    await previous;
    return unlock;
  }
  const repository = createTaskRepository({ db: { async connect() {
    calls.events.push('connect');
    if (failures.connect) throw failures.connect;
    let pending, unlock, actorId;
    const releaseLock = () => { if (unlock) { unlock(); unlock = undefined; } };
    return {
      async query(sql, params) {
        const text = sql.replace(/\s+/g, ' ').trim();
        const step = text.startsWith('SET LOCAL') ? 'timeout'
          : text.startsWith('DELETE FROM public.tasks') ? 'delete'
            : text.startsWith('UPDATE public.tasks SET status') ? 'status'
              : text.startsWith('SELECT assignment.id') ? 'assignments'
                : text.startsWith('SELECT task.id, task.status') ? 'lockTask'
                  : text.includes('FROM public.tasks AS task') ? 'get'
                    : text.includes('FROM public.app_users AS profile') ? 'profile' : text;
        calls.events.push(step);
        calls.queries.push({ step, sql: text, params });
        if (failures[step]) throw failures[step];
        if (step === 'profile') {
          actorId = params[0];
          const row = profilesById ? profilesById[actorId] : currentProfile;
          return { rows: row ? [row] : [] };
        }
        if (step === 'lockTask') {
          onLockAttempt?.(actorId);
          unlock = await acquire();
          pending = structuredClone(state);
          await afterTaskLock?.(actorId);
          const row = pending.tasks.find(row => row.id === params[0]);
          const visible = row && (params[1] === null || pending.assignments.some(assignment => assignment.taskId === row.id && assignment.userId === params[1]));
          return { rows: visible ? [row] : [] };
        }
        if (step === 'assignments') return { rows: pending.assignments.filter(row => row.taskId === params[0]) };
        if (step === 'delete') {
          if (zeroDelete) return { rows: [], rowCount: 0 };
          const row = pending.tasks.find(row => row.id === params[0]);
          if (!row) return { rows: [], rowCount: 0 };
          if (!residualTask) {
            pending.tasks = pending.tasks.filter(row => row.id !== params[0]);
            pending.assignments = pending.assignments.filter(row => row.taskId !== params[0]);
            pending.comments = pending.comments.filter(row => row.taskId !== params[0]);
          }
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
        if (step === 'status') {
          const row = pending.tasks.find(row => row.id === params[0]);
          if (!row || row.status !== params[2]) return { rows: [], rowCount: 0 };
          row.status = params[1];
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
        if (step === 'get') {
          const view = pending || state;
          const row = view.tasks.find(row => row.id === params[0]);
          const assigned = view.assignments.filter(assignment => assignment.taskId === params[0]);
          const visible = row && (params[1] === null || assigned.some(assignment => assignment.userId === params[1]));
          return { rows: visible ? [{ ...row, assignees: assigned.map(assignment => ({ id: assignment.userId, name: 'Employee' })) }] : [] };
        }
        if (step === 'COMMIT') { if (pending) Object.assign(state, pending); releaseLock(); }
        if (step === 'ROLLBACK') { pending = undefined; releaseLock(); }
        return { rows: [] };
      },
      release(error) { calls.events.push('release'); calls.releases.push(error); releaseLock(); },
    };
  }, async query() { assert.fail('deletion must use one transaction client'); } } });
  const service = createTaskService({ tasks: repository, sessions: { async verifySession(token) {
    calls.events.push('verifySession');
    calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user: usersByToken ? usersByToken[token] : actor };
  } } });
  return { service, calls, state, original };
}

test('a manager deletes one task with its modeled cascades and receives success only after commit', async () => {
  const { service, calls, state } = fixture();
  assert.deepEqual(await service.deleteTask('private-token', '41'), { message: 'Task deleted.', taskId: 41 });
  assert.deepEqual(state.tasks.map(row => row.id), [42]);
  assert.deepEqual(state.assignments.map(row => row.taskId), [42]);
  assert.deepEqual(state.comments.map(row => row.taskId), [42]);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'lockTask', 'assignments', 'delete', 'get', 'COMMIT', 'release']);
  assert.deepEqual(calls.tokens, ['private-token']);
  assert.deepEqual(calls.releases, [undefined]);
});

test('deletion uses a bound task ID and relies on database cascades instead of broad child-table deletes', async () => {
  const { service, calls } = fixture();
  await service.deleteTask('token', 41);
  const deletes = calls.queries.filter(query => query.sql.startsWith('DELETE'));
  assert.equal(deletes.length, 1);
  assert.deepEqual(deletes[0].params, [41]);
  assert.match(deletes[0].sql, /^DELETE FROM public.tasks WHERE id = \$1 RETURNING id$/);
});

test('admins can delete tasks in any normal status', async () => {
  for (const status of ['pending', 'in_progress', 'completed', 'cancelled']) {
    const { service, state } = fixture({ actor: { ...user, role: 'admin' }, currentProfile: { ...profile, role: 'Admin' }, status });
    await service.deleteTask('token', 41);
    assert.equal(state.tasks.some(row => row.id === 41), false);
  }
});

test('employees, HR, disabled accounts and missing identities cannot delete or claim a manager role', async () => {
  for (const [actor, code] of [[{ ...user, role: 'employee' }, ERROR_CODES.FORBIDDEN],
    [{ ...user, role: 'hr' }, ERROR_CODES.FORBIDDEN], [{ ...user, active: false }, ERROR_CODES.FORBIDDEN],
    [{ ...user, role: 'Owner' }, ERROR_CODES.FORBIDDEN], [null, ERROR_CODES.UNAUTHENTICATED]]) {
    const { service, calls, state, original } = fixture({ actor });
    await assert.rejects(service.deleteTask('token', 41, { role: 'admin', user }), hasCode(code));
    assert.equal(calls.events.includes('connect'), false);
    assert.deepEqual(state, original);
  }
});

test('role downgrade, deactivation and profile loss are rechecked before task locking or deletion', async () => {
  for (const currentProfile of [null, { ...profile, role: 'Employee' }, { ...profile, role: 'HR' }, { ...profile, active: false }]) {
    const { service, calls } = fixture({ currentProfile });
    await assert.rejects(service.deleteTask('token', 41), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.events.includes('lockTask'), false);
    assert.equal(calls.events.includes('delete'), false);
  }
});

test('invalid IDs stop before connection acquisition, while missing tasks return not found', async () => {
  const { service, calls } = fixture();
  for (const id of ['41 OR 1=1', '01', 0]) {
    await assert.rejects(service.deleteTask('token', id), hasCode(ERROR_CODES.VALIDATION_ERROR));
  }
  assert.equal(calls.events.includes('connect'), false);
  const missing = fixture({ missing: true });
  await assert.rejects(missing.service.deleteTask('token', 41), hasCode(ERROR_CODES.NOT_FOUND));
  assert.equal(missing.calls.events.includes('delete'), false);
});

test('later lookup and repeated deletion return not found after successful deletion', async () => {
  const { service, state } = fixture();
  await service.deleteTask('token', 41);
  await assert.rejects(service.getTask('token', 41), hasCode(ERROR_CODES.NOT_FOUND));
  await assert.rejects(service.deleteTask('token', 41), hasCode(ERROR_CODES.NOT_FOUND));
  assert.deepEqual(state.tasks.map(row => row.id), [42]);
});

test('database errors roll back the task and modeled dependent records and hide diagnostics', async () => {
  for (const step of ['profile', 'lockTask', 'assignments', 'delete', 'get', 'COMMIT']) {
    const { service, calls, state, original } = fixture({ failures: { [step]: new Error('private database error') } });
    await assert.rejects(service.deleteTask('private-token', 41), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
      && !JSON.stringify(error).includes('private'));
    assert.deepEqual(state, original);
    assert.equal(calls.events.includes('ROLLBACK'), true);
    assert.equal(calls.releases.length, 1);
  }
});

test('zero-row deletion and a task still visible afterward cannot report successful deletion', async () => {
  for (const options of [{ zeroDelete: true }, { residualTask: true }]) {
    const { service, state, original } = fixture(options);
    await assert.rejects(service.deleteTask('token', 41), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.deepEqual(state, original);
  }
});

test('failed rollback discards the connection and preserves the original safe error', async () => {
  const original = new Error('private delete error');
  const cleanup = new Error('private rollback error');
  const { service, calls } = fixture({ failures: { delete: original, ROLLBACK: cleanup } });
  await assert.rejects(service.deleteTask('token', 41), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
    && error.cause === original && !JSON.stringify(error).includes('private'));
  assert.deepEqual(calls.releases, [cleanup]);
});

test('an employee waiting behind deletion cannot update or recreate the removed task', { timeout: 5000 }, async () => {
  const managerLocked = Promise.withResolvers();
  const allowManager = Promise.withResolvers();
  const employeeAttempted = Promise.withResolvers();
  const { service, state, calls } = fixture({
    usersByToken: { manager: user, employee: { ...user, id: EMPLOYEE, role: 'employee' } },
    profilesById: { [MANAGER]: profile, [EMPLOYEE]: { ...profile, id: EMPLOYEE, role: 'Employee' } },
    onLockAttempt(id) { if (id === EMPLOYEE) employeeAttempted.resolve(); },
    async afterTaskLock(id) { if (id === MANAGER) { managerLocked.resolve(); await allowManager.promise; } },
  });
  const manager = service.deleteTask('manager', 41);
  await managerLocked.promise;
  const employee = assert.rejects(service.updateTaskStatus('employee', 41, { status: 'completed' }), hasCode(ERROR_CODES.NOT_FOUND));
  await employeeAttempted.promise;
  allowManager.resolve();
  await manager;
  await employee;
  assert.deepEqual(state.tasks.map(row => row.id), [42]);
  assert.equal(calls.events.includes('status'), false);
});

test('session failures keep safe codes, and provider outages cannot become anonymous deletion', async () => {
  for (const sessionError of [new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.'), new Error('private auth error')]) {
    const { service, calls } = fixture({ sessionError });
    await assert.rejects(service.deleteTask('private-token', 41), error => sessionError instanceof AppError
      ? error === sessionError : hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error) && !JSON.stringify(error).includes('private'));
    assert.equal(calls.events.includes('connect'), false);
  }
});
