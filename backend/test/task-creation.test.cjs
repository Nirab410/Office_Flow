const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createTaskRepository } = require('../repositories/tasks');
const { createTaskService } = require('../tasks/service');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const CREATOR_ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const ASSIGNEE_ID = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const NOW = Date.parse('2026-12-12T12:00:00Z');
const input = { title: '  Monthly report  ', description: ' Prepare the report. ', assigneeId: ASSIGNEE_ID, priority: 'High', dueDate: '2026-12-13' };
const defaultActor = { id: CREATOR_ID, name: 'Manager', email: 'manager@example.com', role: 'manager', active: true };
const defaultProfile = { id: CREATOR_ID, name: 'Manager', role: 'Manager', active: true };
const defaultAssignee = { id: ASSIGNEE_ID, employeeId: 17, name: 'Ayesha', role: 'Employee', active: true, employmentStatus: 'active' };
const hasCode = code => error => error instanceof AppError && error.code === code;

/** Simulates transaction boundaries; live SQL is separately checked with non-executing EXPLAIN. */
function fixture({ actor = { ...defaultActor }, profile = { ...defaultProfile }, assignee = { ...defaultAssignee },
  sessionError, failures = {}, missingTask = false, missingAssignment = false, commitThenFail = false,
  clock = () => NOW } = {}) {
  const calls = { events: [], queries: [], verifyTokens: [], releaseErrors: [] };
  const committed = { tasks: [], assignments: [] };
  let pending;
  const client = {
    async query(sql, params) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      let step;
      if (normalized.startsWith('SET LOCAL')) step = 'timeout';
      else if (normalized.includes('INSERT INTO public.tasks ')) step = 'task';
      else if (normalized.includes('INSERT INTO public.task_assignments ')) step = 'assignment';
      else if (normalized.includes('FROM public.app_users') && normalized.includes('JOIN public.employees')) step = 'assignee';
      else if (normalized.includes('FROM public.app_users')) step = 'creator';
      else step = normalized;
      calls.events.push(step);
      calls.queries.push({ step, sql: normalized, params });
      if (failures[step]) throw failures[step];
      if (step === 'BEGIN') pending = { tasks: [], assignments: [] };
      if (step === 'ROLLBACK') pending = undefined;
      if (step === 'creator') return { rows: profile ? [profile] : [] };
      if (step === 'assignee') return { rows: assignee ? [assignee] : [] };
      if (step === 'task') {
        if (missingTask) return { rowCount: 0, rows: [] };
        assert.ok(pending, 'task writes require a transaction');
        const row = { id: 41, title: params[0], description: params[1], createdBy: params[2], priority: params[3],
          status: 'pending', startDate: null, dueDate: params[4], privateDiagnostic: 'never return this' };
        pending.tasks.push(row);
        return { rowCount: 1, rows: [row] };
      }
      if (step === 'assignment') {
        if (missingAssignment) return { rowCount: 0, rows: [] };
        assert.ok(pending, 'assignment writes require a transaction');
        pending.assignments.push({ taskId: params[0], employeeId: params[1], assignedBy: params[2] });
        return { rowCount: 1, rows: [{ id: 7 }] };
      }
      if (step === 'COMMIT') {
        committed.tasks.push(...pending.tasks);
        committed.assignments.push(...pending.assignments);
        pending = undefined;
        if (commitThenFail) throw new Error('private lost commit response');
      }
      return { rows: [], rowCount: null };
    },
    release(error) { calls.events.push('release'); calls.releaseErrors.push(error); },
  };
  const repository = createTaskRepository({ db: {
    async connect() {
      calls.events.push('connect');
      if (failures.connect) throw failures.connect;
      return client;
    },
    async query() { assert.fail('transaction statements must not use pool.query'); },
  } });
  const service = createTaskService({
    tasks: repository,
    now: clock,
    sessions: { async verifySession(accessToken) {
      calls.events.push('verifySession');
      calls.verifyTokens.push(accessToken);
      if (sessionError) throw sessionError;
      return { user: actor };
    } },
  });
  return { service, calls, committed, repository };
}

test('task creation verifies the exact token and commits the task and numeric employee assignment together', async () => {
  const { service, calls, committed } = fixture();
  const result = await service.createTask('private-access-token', input);
  assert.deepEqual(result, { task: {
    id: 41, title: 'Monthly report', description: 'Prepare the report.', createdBy: CREATOR_ID,
    priority: 'high', status: 'pending', startDate: null, dueDate: '2026-12-13',
    assignees: [{ id: ASSIGNEE_ID, name: 'Ayesha' }],
  } });
  assert.deepEqual(calls.verifyTokens, ['private-access-token']);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'creator', 'assignee', 'task', 'assignment', 'COMMIT', 'release']);
  assert.equal(committed.tasks.length, 1);
  assert.deepEqual(committed.assignments, [{ taskId: 41, employeeId: 17, assignedBy: CREATOR_ID }]);
  assert.deepEqual(calls.releaseErrors, [undefined]);
  assert.equal(JSON.stringify(result).includes('private-access-token'), false);
  assert.equal(JSON.stringify(result).includes('privateDiagnostic'), false);
  assert.equal(JSON.stringify(result).includes('employeeId'), false);
});

test('creator, assigning identity and initial status cannot be supplied by a request body', async () => {
  const { service, calls } = fixture();
  const result = await service.createTask('token', { ...input, actor: { role: 'admin', id: ASSIGNEE_ID },
    createdBy: ASSIGNEE_ID, assignedBy: ASSIGNEE_ID, status: 'completed', startDate: '2020-01-01',
    assigneeName: 'Forged name', employeeId: 999,
  });
  assert.equal(result.task.createdBy, CREATOR_ID);
  assert.equal(result.task.status, 'pending');
  assert.deepEqual(result.task.assignees, [{ id: ASSIGNEE_ID, name: 'Ayesha' }]);
  assert.deepEqual(calls.queries.find(query => query.step === 'assignment').params, [41, 17, CREATOR_ID]);
});

test('text and UUIDs are bound as SQL parameters and status is a server-owned literal', async () => {
  const { service, calls } = fixture();
  const title = "Report'); DROP TABLE tasks; --";
  await service.createTask('token', { ...input, title });
  const taskQuery = calls.queries.find(query => query.step === 'task');
  assert.deepEqual(taskQuery.params, [title, 'Prepare the report.', CREATOR_ID, 'high', '2026-12-13']);
  assert.equal(taskQuery.sql.includes(title), false);
  assert.match(taskQuery.sql, /VALUES \(\$1, \$2, \$3, \$4, 'pending', \$5::date\)/);
  assert.match(taskQuery.sql, /to_char\(due_date, 'YYYY-MM-DD'\)/);
  assert.deepEqual(calls.queries.find(query => query.step === 'creator').params, [CREATOR_ID]);
  assert.deepEqual(calls.queries.find(query => query.step === 'assignee').params, [ASSIGNEE_ID]);
});

test('creator and assignee records are held stable with shared row locks during creation', async () => {
  const { service, calls } = fixture();
  await service.createTask('token', input);
  assert.match(calls.queries.find(query => query.step === 'creator').sql, /FOR SHARE OF profile, application_role$/);
  const assigneeQuery = calls.queries.find(query => query.step === 'assignee').sql;
  assert.match(assigneeQuery, /employee.user_id = profile.id/);
  assert.match(assigneeQuery, /FOR SHARE OF profile, application_role, employee$/);
});

test('session failures and non-management roles stop before obtaining a database connection', async () => {
  for (const sessionError of [new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.'),
    new AppError(ERROR_CODES.FORBIDDEN, 'Account disabled.'), new AppError(ERROR_CODES.RATE_LIMITED, 'Try later.')]) {
    const { service, calls } = fixture({ sessionError });
    await assert.rejects(service.createTask('token', input), error => error === sessionError);
    assert.deepEqual(calls.events, ['verifySession']);
  }
  for (const actor of [{ ...defaultActor, role: 'employee' }, { ...defaultActor, role: 'hr' },
    { ...defaultActor, active: false }, { ...defaultActor, role: 'Owner' }]) {
    const { service, calls } = fixture({ actor });
    await assert.rejects(service.createTask('token', { ...input, role: 'admin' }), hasCode(ERROR_CODES.FORBIDDEN));
    assert.deepEqual(calls.events, ['verifySession']);
  }
});

test('missing verified identities cannot be replaced by claimed request identities', async () => {
  const { service, calls } = fixture({ actor: null });
  await assert.rejects(service.createTask('token', { ...input, user: defaultActor }), hasCode(ERROR_CODES.UNAUTHENTICATED));
  assert.deepEqual(calls.events, ['verifySession']);
});

test('invalid task data is rejected before starting a transaction', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.createTask('token', { ...input, dueDate: '2026-02-30' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.deepEqual(calls.events, ['verifySession']);
});

test('role changes, deactivation and a missing creator profile are rechecked before any writes', async () => {
  for (const profile of [null, { ...defaultProfile, role: 'Employee' }, { ...defaultProfile, role: 'HR' },
    { ...defaultProfile, active: false }, { ...defaultProfile, id: ASSIGNEE_ID }, { ...defaultProfile, role: 'Owner' }]) {
    const { service, calls, committed } = fixture({ profile });
    await assert.rejects(service.createTask('token', input), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.events.includes('assignee'), false);
    assert.equal(calls.events.includes('task'), false);
    assert.equal(calls.events.includes('ROLLBACK'), true);
    assert.deepEqual(committed, { tasks: [], assignments: [] });
    assert.equal(calls.releaseErrors.length, 1);
  }
});

test('both supported management roles can create tasks after a fresh database check', async () => {
  for (const [publicRole, databaseRole] of [['manager', 'Manager'], ['admin', 'Admin']]) {
    const { service, committed } = fixture({ actor: { ...defaultActor, role: publicRole }, profile: { ...defaultProfile, role: databaseRole } });
    await service.createTask('token', input);
    assert.equal(committed.tasks.length, 1);
  }
});

test('users of every supported role can be assigned work if their account and employee record are active', async () => {
  for (const role of ['Admin', 'Manager', 'HR', 'Employee']) {
    const { service, committed } = fixture({ assignee: { ...defaultAssignee, role } });
    await service.createTask('token', input);
    assert.equal(committed.assignments.length, 1);
  }
});

test('nonexistent, unonboarded, inactive, resigned and unsupported assignees are rejected before task insertion', async () => {
  for (const assignee of [null, { ...defaultAssignee, employeeId: null }, { ...defaultAssignee, employeeId: 0 },
    { ...defaultAssignee, active: false }, { ...defaultAssignee, active: null },
    { ...defaultAssignee, employmentStatus: 'inactive' }, { ...defaultAssignee, employmentStatus: 'resigned' },
    { ...defaultAssignee, employmentStatus: null }, { ...defaultAssignee, id: CREATOR_ID }, { ...defaultAssignee, role: 'Owner' }]) {
    const { service, calls, committed } = fixture({ assignee });
    await assert.rejects(service.createTask('token', input), error => hasCode(ERROR_CODES.VALIDATION_ERROR)(error)
      && Object.hasOwn(error.fieldErrors, 'assigneeId'));
    assert.equal(calls.events.includes('task'), false);
    assert.equal(calls.events.includes('ROLLBACK'), true);
    assert.deepEqual(committed, { tasks: [], assignments: [] });
  }
});

test('a creator with an employee record can assign a task to themselves', async () => {
  const { service, committed } = fixture({ assignee: { ...defaultAssignee, id: CREATOR_ID, role: 'Manager' } });
  await service.createTask('token', { ...input, assigneeId: CREATOR_ID });
  assert.deepEqual(committed.assignments, [{ taskId: 41, employeeId: 17, assignedBy: CREATOR_ID }]);
});

test('a due date that becomes past during a lock wait is rejected before insertion', async () => {
  let reads = 0;
  const { service, calls } = fixture({ clock: () => Date.parse(reads++ === 0 ? '2026-12-12T17:59:59Z' : '2026-12-12T18:00:00Z') });
  await assert.rejects(service.createTask('token', { ...input, dueDate: '2026-12-12' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(calls.events.includes('task'), false);
  assert.equal(calls.events.includes('ROLLBACK'), true);
});

test('database failures roll back both writes, release the client and hide private details', async () => {
  for (const step of ['timeout', 'creator', 'assignee', 'task', 'assignment', 'COMMIT']) {
    const failure = new Error('private database URL and SQL diagnostics');
    const { service, calls, committed } = fixture({ failures: { [step]: failure } });
    await assert.rejects(service.createTask('private-token', input), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
      && error.cause === failure && !JSON.stringify(error).includes('private database URL')
      && !JSON.stringify(error).includes('private-token'));
    assert.equal(calls.events.includes('ROLLBACK'), true);
    assert.equal(calls.releaseErrors.length, 1);
    assert.deepEqual(committed, { tasks: [], assignments: [] });
  }
});

test('a missing inserted task or assignment is an error, never a successful partial creation', async () => {
  for (const options of [{ missingTask: true }, { missingAssignment: true }]) {
    const { service, calls, committed } = fixture(options);
    await assert.rejects(service.createTask('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(calls.events.includes('COMMIT'), false);
    assert.equal(calls.events.includes('ROLLBACK'), true);
    assert.deepEqual(committed, { tasks: [], assignments: [] });
  }
});

test('connection acquisition and BEGIN failures are reported safely without leaking connections', async () => {
  const failure = new Error('private connection failure');
  const unavailable = fixture({ failures: { connect: failure } });
  await assert.rejects(unavailable.service.createTask('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.equal(unavailable.calls.releaseErrors.length, 0);
  const beginFailure = fixture({ failures: { BEGIN: failure } });
  await assert.rejects(beginFailure.service.createTask('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.equal(beginFailure.calls.events.includes('ROLLBACK'), false);
  assert.deepEqual(beginFailure.calls.releaseErrors, [failure]);
});

test('a failed rollback destroys the connection while preserving the original safe service error', async () => {
  const original = new Error('private assignment failure');
  const cleanup = new Error('private rollback failure');
  const { service, calls } = fixture({ failures: { assignment: original, ROLLBACK: cleanup } });
  await assert.rejects(service.createTask('token', input), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
    && error.cause === original && !JSON.stringify(error).includes('private'));
  assert.deepEqual(calls.releaseErrors, [cleanup]);
});

test('unexpected session-provider failures are safe service errors and never fall back to a claimed user', async () => {
  const { service, calls } = fixture({ sessionError: new Error('private auth transport failure') });
  await assert.rejects(service.createTask('private-token', { ...input, user: defaultActor }), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
    && !JSON.stringify(error).includes('private'));
  assert.deepEqual(calls.events, ['verifySession']);
});

test('an uncertain commit response is not retried automatically or reported as a successful response', async () => {
  const { service, calls, committed } = fixture({ commitThenFail: true });
  await assert.rejects(service.createTask('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.equal(committed.tasks.length, 1);
  assert.equal(committed.assignments.length, 1);
  assert.equal(calls.events.filter(event => event === 'task').length, 1);
  assert.equal(calls.releaseErrors.length, 1);
});
