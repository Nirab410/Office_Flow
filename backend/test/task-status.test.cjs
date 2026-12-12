const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createTaskRepository } = require('../repositories/tasks');
const { createTaskService } = require('../tasks/service');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER_ID = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const actor = { id: ID, name: 'Ayesha', email: 'ayesha@example.com', role: 'employee', active: true };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const initialTask = { id: 41, title: 'Monthly report', description: 'Office work', createdBy: OTHER_ID,
  priority: 'high', status: 'pending', startDate: null, dueDate: '2026-12-20',
  privateDiagnostic: 'private task data', assignees: [{ id: ID, name: 'Ayesha', employeeId: 17 }] };
const hasCode = code => error => error instanceof AppError && error.code === code;

/** Models checked-out clients and serialized task locks; live SQL is checked separately with EXPLAIN. */
function fixture({ user = { ...actor }, currentProfile = { ...profile }, task = initialTask, sessionError,
  failures = {}, missingUpdate = false, missingRead = false, wrongReadStatus = false,
  beforeTaskLock, beforeAssignments, afterTaskLock, onLockAttempt, usersByToken, profilesById } = {}) {
  const state = { task: task ? structuredClone(task) : null };
  const calls = { events: [], queries: [], tokens: [], releases: [], updates: [] };
  let lockTail = Promise.resolve();
  async function acquireTaskLock() {
    const previous = lockTail;
    let unlock;
    lockTail = new Promise(resolve => { unlock = resolve; });
    await previous;
    return unlock;
  }
  const repository = createTaskRepository({ db: { async connect() {
    calls.events.push('connect');
    if (failures.connect) throw failures.connect;
    let pending;
    let unlock;
    let actorId;
    const releaseLock = () => { if (unlock) { unlock(); unlock = undefined; } };
    return {
      async query(sql, params) {
        const text = sql.replace(/\s+/g, ' ').trim();
        const step = text.startsWith('SET LOCAL') ? 'timeout'
          : text.startsWith('UPDATE public.tasks') ? 'update'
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
          unlock = await acquireTaskLock();
          beforeTaskLock?.(state);
          pending = state.task ? structuredClone(state.task) : null;
          await afterTaskLock?.(actorId);
          const visible = pending && pending.id === params[0]
            && (params[1] === null || pending.assignees.some(person => person.id === params[1]));
          return { rows: visible ? [{ id: pending.id, status: pending.status }] : [] };
        }
        if (step === 'assignments') {
          beforeAssignments?.(pending);
          return { rows: pending.assignees.map((person, index) => ({ id: index + 1, userId: person.id })) };
        }
        if (step === 'update') {
          if (missingUpdate || pending.status !== params[2]) return { rows: [], rowCount: 0 };
          calls.updates.push({ actorId, taskId: params[0], status: params[1], previousStatus: params[2] });
          pending.status = params[1];
          return { rows: [{ id: pending.id }], rowCount: 1 };
        }
        if (step === 'get') {
          const visible = pending && (params[1] === null || pending.assignees.some(person => person.id === params[1]));
          return { rows: missingRead || !visible ? [] : [{ ...pending, status: wrongReadStatus ? 'wrong' : pending.status }] };
        }
        if (step === 'COMMIT') { if (pending) state.task = pending; releaseLock(); }
        if (step === 'ROLLBACK') { pending = undefined; releaseLock(); }
        return { rows: [] };
      },
      release(error) { calls.events.push('release'); calls.releases.push(error); releaseLock(); },
    };
  }, async query() { assert.fail('status updates require one transaction client'); } } });
  const service = createTaskService({ tasks: repository, sessions: { async verifySession(token) {
    calls.events.push('verifySession');
    calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user: usersByToken ? usersByToken[token] : user };
  } } });
  return { service, calls, state };
}

test('an assigned employee can update status using locked database facts and receives a public task after commit', async () => {
  const { service, calls, state } = fixture();
  const result = await service.updateTaskStatus('private-token', '41', { status: 'In Progress' });
  assert.equal(result.task.status, 'in_progress');
  assert.equal(state.task.status, 'in_progress');
  assert.deepEqual(result.task.assignees, [{ id: ID, name: 'Ayesha' }]);
  assert.deepEqual(calls.tokens, ['private-token']);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'lockTask', 'assignments', 'update', 'get', 'COMMIT', 'release']);
  assert.deepEqual(calls.queries.find(query => query.step === 'update').params, [41, 'in_progress', 'pending']);
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.equal(JSON.stringify(result).includes('employeeId'), false);
});

test('the role/ownership/status request cannot modify other task fields or supply the previous database status', async () => {
  const { service, calls, state } = fixture();
  await service.updateTaskStatus('token', 41, { status: 'Completed', title: 'Forged edit', priority: 'low',
    createdBy: ID, assigneeIds: [OTHER_ID], role: 'admin', previousStatus: 'cancelled', actor: { role: 'admin' } });
  assert.equal(state.task.title, initialTask.title);
  assert.equal(state.task.priority, 'high');
  assert.deepEqual(state.task.assignees, initialTask.assignees);
  assert.deepEqual(calls.queries.find(query => query.step === 'update').params, [41, 'completed', 'pending']);
  const sql = calls.queries.find(query => query.step === 'update').sql;
  assert.match(sql, /SET status = \$2, updated_at = CURRENT_TIMESTAMP/);
  assert.match(sql, /status IS NOT DISTINCT FROM \$3::text/);
  assert.equal(sql.includes('Forged edit'), false);
});

test('SQL locks the visible parent task first and then its assignments/employee links in a stable order', async () => {
  const { service, calls } = fixture();
  await service.updateTaskStatus('token', 41, { status: 'completed' });
  const parent = calls.queries.find(query => query.step === 'lockTask');
  assert.deepEqual(parent.params, [41, ID]);
  assert.match(parent.sql, /visible_employee.user_id = \$2/);
  assert.match(parent.sql, /FOR UPDATE OF task$/);
  const children = calls.queries.find(query => query.step === 'assignments');
  assert.deepEqual(children.params, [41]);
  assert.match(children.sql, /ORDER BY assignment.id FOR SHARE OF assignment, employee$/);
});

test('employees can progress or reopen assigned work, including shared assignments', async () => {
  for (const status of ['pending', 'in_progress', 'completed']) {
    const { service, state } = fixture({ task: { ...initialTask, status: 'completed',
      assignees: [{ id: OTHER_ID, name: 'Manager' }, ...initialTask.assignees] } });
    await service.updateTaskStatus('token', 41, { status });
    assert.equal(state.task.status, status);
  }
});

test('managers and admins can change workspace tasks, cancel work and reopen cancelled work', async () => {
  for (const [role, databaseRole] of [['manager', 'Manager'], ['admin', 'Admin']]) {
    const { service, state } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole },
      task: { ...initialTask, assignees: [] } });
    await service.updateTaskStatus('token', 41, { status: 'Cancelled' });
    assert.equal(state.task.status, 'cancelled');
    await service.updateTaskStatus('token', 41, { status: 'To Do' });
    assert.equal(state.task.status, 'pending');
  }
});

test('employees cannot cancel work or change cancelled tasks, including repeated cancellation', async () => {
  for (const [task, status] of [[initialTask, 'cancelled'], [{ ...initialTask, status: 'cancelled' }, 'pending'],
    [{ ...initialTask, status: 'cancelled' }, 'cancelled']]) {
    const { service, calls, state } = fixture({ task });
    await assert.rejects(service.updateTaskStatus('token', 41, { status }), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.updates.length, 0);
    assert.equal(state.task.status, task.status);
  }
});

test('HR, disabled users, unsupported roles and missing identities fail before obtaining a connection', async () => {
  for (const [user, code] of [[{ ...actor, role: 'hr' }, ERROR_CODES.FORBIDDEN],
    [{ ...actor, active: false }, ERROR_CODES.FORBIDDEN], [{ ...actor, role: 'Owner' }, ERROR_CODES.FORBIDDEN],
    [null, ERROR_CODES.UNAUTHENTICATED]]) {
    const { service, calls } = fixture({ user });
    await assert.rejects(service.updateTaskStatus('token', 41, { status: 'completed', role: 'admin' }), hasCode(code));
    assert.equal(calls.events.includes('connect'), false);
  }
});

test('invalid route IDs and status payloads fail before starting a transaction', async () => {
  const { service, calls } = fixture();
  for (const [id, input] of [['01', { status: 'completed' }], [41, null], [41, {}], [41, { status: 'Done' }]]) {
    await assert.rejects(service.updateTaskStatus('token', id, input), hasCode(ERROR_CODES.VALIDATION_ERROR));
  }
  assert.equal(calls.events.includes('connect'), false);
});

test('foreign and missing tasks produce the same not-found response without any status write', async () => {
  for (const task of [null, { ...initialTask, assignees: [{ id: OTHER_ID, name: 'Manager' }] }]) {
    const { service, calls } = fixture({ task });
    await assert.rejects(service.updateTaskStatus('token', 41, { status: 'completed', assigneeIds: [ID] }), error => hasCode(ERROR_CODES.NOT_FOUND)(error)
      && error.message === 'Task not found.');
    assert.equal(calls.updates.length, 0);
  }
});

test('assignment removal between the visibility query and child locks is rechecked before updating', async () => {
  const { service, calls } = fixture({ beforeAssignments(task) { task.assignees = []; } });
  await assert.rejects(service.updateTaskStatus('token', 41, { status: 'completed' }), hasCode(ERROR_CODES.NOT_FOUND));
  assert.equal(calls.updates.length, 0);
});

test('role downgrade and account deactivation are rechecked within the transaction', async () => {
  for (const currentProfile of [null, { ...profile, role: 'HR' }, { ...profile, active: false }]) {
    const { service, calls } = fixture({ currentProfile });
    await assert.rejects(service.updateTaskStatus('token', 41, { status: 'completed' }), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.events.includes('lockTask'), false);
  }
  const downgraded = fixture({ user: { ...actor, role: 'manager' }, task: { ...initialTask, assignees: [] } });
  await assert.rejects(downgraded.service.updateTaskStatus('token', 41, { status: 'cancelled' }), hasCode(ERROR_CODES.NOT_FOUND));
  assert.equal(downgraded.calls.updates.length, 0);
});

test('repeating the current status is idempotent after permission checks and performs no UPDATE', async () => {
  const { service, calls } = fixture();
  assert.equal((await service.updateTaskStatus('token', 41, { status: 'To Do' })).task.status, 'pending');
  assert.equal(calls.updates.length, 0);
  assert.equal(calls.events.includes('assignments'), true);
  assert.equal(calls.events.includes('COMMIT'), true);
});

test('a status committed while waiting for the task lock is used for authorization', async () => {
  const { service, calls } = fixture({ beforeTaskLock(state) { state.task.status = 'cancelled'; } });
  await assert.rejects(service.updateTaskStatus('token', 41, { status: 'completed', previousStatus: 'pending' }), hasCode(ERROR_CODES.FORBIDDEN));
  assert.equal(calls.updates.length, 0);
});

test('a concurrent employee update waits for a manager cancellation and cannot reopen it', { timeout: 5000 }, async () => {
  const managerLocked = Promise.withResolvers();
  const allowManager = Promise.withResolvers();
  const employeeAttempted = Promise.withResolvers();
  const { service, calls, state } = fixture({
    usersByToken: { manager: { ...actor, id: OTHER_ID, role: 'manager' }, employee: actor },
    profilesById: { [OTHER_ID]: { ...profile, id: OTHER_ID, role: 'Manager' }, [ID]: profile },
    onLockAttempt(id) { if (id === ID) employeeAttempted.resolve(); },
    async afterTaskLock(id) { if (id === OTHER_ID) { managerLocked.resolve(); await allowManager.promise; } },
  });
  const manager = service.updateTaskStatus('manager', 41, { status: 'cancelled' });
  await managerLocked.promise;
  const employee = service.updateTaskStatus('employee', 41, { status: 'completed' });
  const rejected = assert.rejects(employee, hasCode(ERROR_CODES.FORBIDDEN));
  await employeeAttempted.promise;
  allowManager.resolve();
  await manager;
  await rejected;
  assert.equal(state.task.status, 'cancelled');
  assert.deepEqual(calls.updates, [{ actorId: OTHER_ID, taskId: 41, status: 'cancelled', previousStatus: 'pending' }]);
});

test('database failures roll back status writes, release the client and keep diagnostics private', async () => {
  for (const step of ['profile', 'lockTask', 'assignments', 'update', 'get', 'COMMIT']) {
    const { service, calls, state } = fixture({ failures: { [step]: new Error('private database error') } });
    await assert.rejects(service.updateTaskStatus('private-token', 41, { status: 'completed' }), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
      && !JSON.stringify(error).includes('private'));
    assert.equal(state.task.status, 'pending');
    assert.equal(calls.events.includes('ROLLBACK'), true);
    assert.equal(calls.releases.length, 1);
  }
});

test('an update affecting zero rows or an inconsistent final read cannot report success', async () => {
  for (const options of [{ missingUpdate: true }, { missingRead: true }, { wrongReadStatus: true }]) {
    const { service, calls, state } = fixture(options);
    await assert.rejects(service.updateTaskStatus('token', 41, { status: 'completed' }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(state.task.status, 'pending');
    assert.equal(calls.events.includes('COMMIT'), false);
  }
});

test('session failures retain their safe codes and never use a claimed request user', async () => {
  for (const sessionError of [new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.'), new Error('private provider failure')]) {
    const { service, calls } = fixture({ sessionError });
    await assert.rejects(service.updateTaskStatus('private-token', 41, { status: 'completed', user: actor }), error => (
      sessionError instanceof AppError ? error === sessionError
        : hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error) && !JSON.stringify(error).includes('private')
    ));
    assert.equal(calls.events.includes('connect'), false);
  }
});
