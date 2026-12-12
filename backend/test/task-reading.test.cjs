const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createTaskRepository } = require('../repositories/tasks');
const { createTaskService } = require('../tasks/service');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER_ID = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const actor = { id: ID, name: 'Ayesha', email: 'ayesha@example.com', role: 'employee', active: true };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const hasCode = code => error => error instanceof AppError && error.code === code;
function record(id, userIds, overrides = {}) {
  return { id, title: `Report ${id}`, description: 'Office work', createdBy: OTHER_ID, priority: 'high', status: 'pending',
    startDate: null, dueDate: '2026-12-20', privateDiagnostic: 'private row details',
    assignees: userIds.map(id => ({ id, name: id === ID ? 'Ayesha' : 'Hasan', employeeId: 17, email: 'private@example.com' })), ...overrides };
}
const data = [
  record(9, [ID], { status: 'in_progress', description: 'Budget 100%_draft \\plan' }),
  record(8, [OTHER_ID], { title: 'Private report', status: 'completed', priority: 'low' }),
  record(7, [ID, OTHER_ID], { title: 'Team planning' }),
  record(6, [], { title: 'Cancelled briefing', status: 'cancelled', priority: 'urgent' }),
  record(5, [ID], { status: 'completed', priority: 'low' }),
];

/** Models rows for service behavior; SQL predicates/parameters and live query plans are checked separately. */
function fixture({ user = { ...actor }, currentProfile = { ...profile }, records = data,
  sessionError, failures = {}, forcedRows } = {}) {
  const calls = { events: [], queries: [], tokens: [], releases: [] };
  const repository = createTaskRepository({ db: {
    async connect() {
      calls.events.push('connect');
      if (failures.connect) throw failures.connect;
      return {
        async query(sql, params) {
          const text = sql.replace(/\s+/g, ' ').trim();
          const step = text.startsWith('SET LOCAL') ? 'timeout'
            : text.includes('FROM public.tasks AS task') ? (text.includes('WHERE task.id = $1') ? 'get' : 'list')
              : text.includes('FROM public.app_users AS profile') ? 'profile' : text;
          calls.events.push(step);
          calls.queries.push({ step, sql: text, params });
          if (failures[step]) throw failures[step];
          if (step === 'profile') return { rows: currentProfile ? [currentProfile] : [] };
          if (step === 'list' || step === 'get') {
            if (forcedRows) return { rows: forcedRows };
            const assigned = (row, id) => id === null || row.assignees.some(person => person.id === id);
            if (step === 'get') return { rows: records.filter(row => row.id === params[0] && assigned(row, params[1])) };
            const [scope, status, priority, assignee, search, beforeId, limit] = params;
            const matching = records.filter(row => assigned(row, scope) && assigned(row, assignee)
              && (status === null || row.status === status) && (priority === null || row.priority === priority)
              && (beforeId === null || row.id < beforeId)
              && (!search || `${row.title} ${row.description}`.toLowerCase().includes(search.toLowerCase())
                || row.assignees.some(person => person.name.toLowerCase().includes(search.toLowerCase()))));
            return { rows: matching.sort((a, b) => b.id - a.id).slice(0, limit) };
          }
          return { rows: [] };
        },
        release(error) { calls.events.push('release'); calls.releases.push(error); },
      };
    },
    async query() { assert.fail('task reads must use their checked-out transaction client'); },
  } });
  const service = createTaskService({ tasks: repository, sessions: { async verifySession(token) {
    calls.events.push('verifySession');
    calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user };
  } } });
  return { service, calls };
}

test('employee lists contain assigned tasks once, including shared tasks, and expose only public task fields', async () => {
  const { service, calls } = fixture();
  const result = await service.listTasks('private-token');
  assert.deepEqual(result.tasks.map(task => task.id), [9, 7, 5]);
  assert.deepEqual(result.pagination, { limit: 20, hasMore: false, nextBeforeId: null });
  assert.deepEqual(result.tasks[1].assignees, [{ id: ID, name: 'Ayesha' }, { id: OTHER_ID, name: 'Hasan' }]);
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.equal(JSON.stringify(result).includes('employeeId'), false);
  assert.deepEqual(calls.tokens, ['private-token']);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'list', 'COMMIT', 'release']);
  assert.equal(calls.queries.find(query => query.step === 'list').params[0], ID);
});

test('admins, managers and HR can list and inspect workspace tasks, including unassigned work', async () => {
  for (const [role, databaseRole] of [['admin', 'Admin'], ['manager', 'Manager'], ['hr', 'HR']]) {
    const { service, calls } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    assert.deepEqual((await service.listTasks('token')).tasks.map(task => task.id), [9, 8, 7, 6, 5]);
    assert.equal((await service.getTask('token', 6)).task.assignees.length, 0);
    assert.equal(calls.queries.find(query => query.step === 'list').params[0], null);
  }
});

test('pagination uses only visible tasks and resumes strictly below the last returned ID', async () => {
  const { service, calls } = fixture();
  const first = await service.listTasks('token', { limit: '2' });
  assert.deepEqual(first.tasks.map(task => task.id), [9, 7]);
  assert.deepEqual(first.pagination, { limit: 2, hasMore: true, nextBeforeId: 7 });
  assert.equal(calls.queries.find(query => query.step === 'list').params[6], 3);
  const second = await service.listTasks('token', { limit: 2, beforeId: first.pagination.nextBeforeId });
  assert.deepEqual(second.tasks.map(task => task.id), [5]);
  assert.deepEqual(second.pagination, { limit: 2, hasMore: false, nextBeforeId: null });
});

test('an assignee filter narrows employee visibility instead of replacing their ownership scope', async () => {
  const { service, calls } = fixture();
  const result = await service.listTasks('token', { assigneeId: OTHER_ID, role: 'admin', userId: OTHER_ID,
    actor: { ...actor, role: 'admin' }, scope: { assigneeUserId: null } });
  assert.deepEqual(result.tasks.map(task => task.id), [7]);
  const query = calls.queries.find(query => query.step === 'list');
  assert.equal(query.params[0], ID);
  assert.equal(query.params[3], OTHER_ID);
  assert.match(query.sql, /visible_employee.user_id = \$1/);
  assert.match(query.sql, /AND \(\$4::uuid IS NULL OR EXISTS/);
  assert.match(query.sql, /filtered_employee.user_id = \$4/);
});

test('status, priority, text and assignee-name filters are applied before page limits', async () => {
  const { service } = fixture();
  assert.deepEqual((await service.listTasks('token', { status: 'To Do', priority: 'High', search: ' PLANNING ', limit: 1 })).tasks.map(task => task.id), [7]);
  assert.deepEqual((await service.listTasks('token', { search: 'Hasan' })).tasks.map(task => task.id), [7]);
  assert.deepEqual((await service.listTasks('token', { status: 'Completed', priority: 'Low' })).tasks.map(task => task.id), [5]);
});

test('search punctuation is literal and hostile strings remain bound parameters', async () => {
  const { service, calls } = fixture();
  assert.deepEqual((await service.listTasks('token', { search: '100%_draft' })).tasks.map(task => task.id), [9]);
  const search = "%' OR true; --";
  assert.deepEqual((await service.listTasks('token', { search })).tasks, []);
  const query = calls.queries.filter(query => query.step === 'list').at(-1);
  assert.equal(query.params[4], search);
  assert.equal(query.sql.includes(search), false);
  assert.match(query.sql, /strpos\(lower\(/);
});

test('hidden tasks do not affect empty-page pagination metadata', async () => {
  const { service } = fixture({ records: [data[1], data[3]] });
  assert.deepEqual(await service.listTasks('token', { limit: 1 }), {
    tasks: [], pagination: { limit: 1, hasMore: false, nextBeforeId: null },
  });
});

test('individual lookup validates the route ID and applies the authenticated employee scope', async () => {
  const { service, calls } = fixture();
  const result = await service.getTask('private-token', '9');
  assert.equal(result.task.id, 9);
  assert.deepEqual(result.task.assignees, [{ id: ID, name: 'Ayesha' }]);
  const query = calls.queries.find(query => query.step === 'get');
  assert.deepEqual(query.params, [9, ID]);
  assert.match(query.sql, /task.id = \$1 AND \(\$2::uuid IS NULL OR EXISTS/);
  assert.match(query.sql, /visible_employee.user_id = \$2/);
  assert.equal(JSON.stringify(result).includes('private'), false);
});

test('foreign and nonexistent tasks have the same not-found response for employees', async () => {
  const { service } = fixture();
  for (const id of [8, 6, 999]) {
    await assert.rejects(service.getTask('token', id), error => hasCode(ERROR_CODES.NOT_FOUND)(error)
      && error.message === 'Task not found.');
  }
});

test('a role downgrade during the request changes both list and lookup visibility', async () => {
  const { service, calls } = fixture({ user: { ...actor, role: 'manager' } });
  assert.deepEqual((await service.listTasks('token')).tasks.map(task => task.id), [9, 7, 5]);
  await assert.rejects(service.getTask('token', 8), hasCode(ERROR_CODES.NOT_FOUND));
  assert.equal(calls.queries.find(query => query.step === 'list').params[0], ID);
});

test('role promotion uses the current database role rather than stale verified role data', async () => {
  const { service } = fixture({ currentProfile: { ...profile, role: 'Manager' } });
  assert.equal((await service.getTask('token', 8)).task.id, 8);
});

test('invalid filters and task IDs fail before a database connection is acquired', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.listTasks('token', { limit: 101 }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  await assert.rejects(service.getTask('token', '01'), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.deepEqual(calls.events, ['verifySession', 'verifySession']);
});

test('missing or disabled verified users and unsupported roles cannot begin a read transaction', async () => {
  for (const [user, code] of [[null, ERROR_CODES.UNAUTHENTICATED], [{ ...actor, active: false }, ERROR_CODES.FORBIDDEN],
    [{ ...actor, role: 'Owner' }, ERROR_CODES.FORBIDDEN]]) {
    const { service, calls } = fixture({ user });
    await assert.rejects(service.listTasks('token'), hasCode(code));
    await assert.rejects(service.getTask('token', 9), hasCode(code));
    assert.equal(calls.events.includes('connect'), false);
  }
});

test('deactivation and missing profiles after verification deny reads and roll back', async () => {
  for (const currentProfile of [null, { ...profile, active: false }, { ...profile, role: 'Owner' }]) {
    const { service, calls } = fixture({ currentProfile });
    await assert.rejects(service.listTasks('token'), hasCode(ERROR_CODES.FORBIDDEN));
    await assert.rejects(service.getTask('token', 9), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.events.includes('list'), false);
    assert.equal(calls.events.includes('get'), false);
    assert.equal(calls.releases.length, 2);
  }
});

test('session and database failures remain safe errors without leaking query data or tokens', async () => {
  for (const method of ['listTasks', 'getTask']) {
    const original = new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.');
    const denied = fixture({ sessionError: original });
    await assert.rejects(denied.service[method]('private-token', method === 'getTask' ? 9 : {}), error => error === original);
    assert.equal(denied.calls.events.includes('connect'), false);
    for (const step of ['profile', method === 'getTask' ? 'get' : 'list', 'COMMIT']) {
      const { service, calls } = fixture({ failures: { [step]: new Error('private database diagnostic') } });
      await assert.rejects(service[method]('private-token', method === 'getTask' ? 9 : {}), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
        && !JSON.stringify(error).includes('private'));
      assert.equal(calls.events.includes('ROLLBACK'), true);
      assert.equal(calls.releases.length, 1);
    }
  }
});

test('unexpected unauthorized rows fail closed, including the extra row used for pagination', async () => {
  const page = fixture({ forcedRows: [data[0], data[1]] });
  await assert.rejects(page.service.listTasks('token', { limit: 1 }), hasCode(ERROR_CODES.FORBIDDEN));
  const item = fixture({ forcedRows: [data[1]] });
  await assert.rejects(item.service.getTask('token', 8), hasCode(ERROR_CODES.NOT_FOUND));
});

test('malformed repository pages cannot become successful task responses', async () => {
  for (const forcedRows of [[{ ...data[0], assignees: null }], [data[0], data[2], data[4]]]) {
    const { service } = fixture({ forcedRows });
    await assert.rejects(service.listTasks('token', { limit: 1 }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  }
});

test('each page loads task/assignee data in one ordered query without per-task round trips', async () => {
  const { service, calls } = fixture();
  await service.listTasks('token', { limit: 100 });
  const queries = calls.queries.filter(query => query.step === 'list');
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /jsonb_agg\(jsonb_build_object/);
  assert.match(queries[0].sql, /ORDER BY profile.id/);
  assert.match(queries[0].sql, /ORDER BY task.id DESC LIMIT \$7::integer$/);
  assert.equal(queries[0].params[6], 101);
  assert.equal(calls.queries.some(query => /^(INSERT|UPDATE|DELETE)\b/.test(query.sql)), false);
});
