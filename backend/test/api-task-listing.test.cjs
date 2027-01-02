const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createApp } = require('../app');
const { createTaskRouter } = require('../api/task-router');
const { createTaskApiService } = require('../api/task-service');
const { createLazyAuthenticationService } = require('../api/authentication-service');
const { ACCESS_COOKIE } = require('../api/session-cookies');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER_ID = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const TOKEN = 'test-only-private-access-cookie';
const PRIVATE = 'DO_NOT_EXPOSE_PROVIDER_DETAILS';
const actor = { id: ID, name: 'Ayesha', email: 'ayesha@example.test', role: 'employee', active: true };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const roles = { admin: 'Admin', manager: 'Manager', hr: 'HR', employee: 'Employee' };
function row(id, assignees, values = {}) {
  return { id, title: `Report ${id}`, description: 'Office work', createdBy: OTHER_ID,
    priority: 'high', status: 'pending', startDate: null, dueDate: '2026-12-20',
    privateDetails: PRIVATE,
    assignees: assignees.map(id => ({ id, name: id === ID ? 'Ayesha' : 'Hasan', employeeId: 17, email: PRIVATE })), ...values };
}
const data = [row(9, [ID], { status: 'in_progress' }), row(8, [OTHER_ID]),
  row(7, [ID, OTHER_ID], { title: 'Team planning' }), row(6, []),
  row(5, [ID], { status: 'completed', priority: 'low' })];

async function fixture(t, { user = { ...actor }, currentProfile = { ...profile, role: roles[user?.role] },
  records = data, sessionError, buildFailure = false, transactionFailure = false, forcedRows, suppliedService } = {}) {
  const state = { user, profile: currentProfile };
  const calls = { tokens: [], builds: 0, transactions: 0, filters: [], scopes: [], profiles: [] };
  const sessions = { async verifySession(token) {
    calls.tokens.push(token);
    if (sessionError) throw sessionError;
    // Isolated fake Auth: the running application uses the existing Supabase/session verifier.
    if (token !== TOKEN) throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in to access tasks.');
    return { user: state.user };
  } };
  const tasks = createTaskApiService({ sessions, buildRepository() {
    calls.builds++;
    if (buildFailure) throw new Error(PRIVATE);
    return { async withTransaction(work) {
      calls.transactions++;
      if (transactionFailure) throw new Error(PRIVATE);
      return work({
        async lockUserProfile(id) { calls.profiles.push(id); return state.profile; },
        async listVisibleTasks({ scope, filters }) {
          calls.scopes.push(scope);
          calls.filters.push(filters);
          if (forcedRows) return forcedRows;
          const assigned = (task, id) => id === null || task.assignees.some(person => person.id === id);
          return records.filter(task => assigned(task, scope.assigneeUserId) && assigned(task, filters.assigneeId)
            && (filters.status === null || task.status === filters.status)
            && (filters.priority === null || task.priority === filters.priority)
            && (filters.beforeId === null || task.id < filters.beforeId)
            && (!filters.search || `${task.title} ${task.description} ${task.assignees.map(person => person.name).join(' ')}`
              .toLowerCase().includes(filters.search.toLowerCase())))
            .sort((left, right) => right.id - left.id).slice(0, filters.limit + 1);
        },
      });
    } };
  } });
  const server = createApp({ apiRouter: createTaskRouter({ tasks: { ...tasks, ...suppliedService } }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await stopped;
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  function request(query = '', { cookie = `${ACCESS_COOKIE}=${TOKEN}`, method = 'GET', headers = {} } = {}) {
    return fetch(base + '/api/tasks' + query, { method, headers: { Cookie: cookie, ...headers }, signal: AbortSignal.timeout(5000) });
  }
  return { request, calls, state };
}

test('HTTP task listing reads only the access cookie and returns the employee assigned/shared tasks', async t => {
  const { request, calls } = await fixture(t);
  const response = await request(`?role=admin&actor=admin&userId=${OTHER_ID}&accessToken=forged&scope=all`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  const body = await response.json();
  assert.deepEqual(body.tasks.map(task => task.id), [9, 7, 5]);
  assert.deepEqual(body.pagination, { limit: 20, hasMore: false, nextBeforeId: null });
  assert.deepEqual(body.tasks[1].assignees, [{ id: ID, name: 'Ayesha' }, { id: OTHER_ID, name: 'Hasan' }]);
  assert.deepEqual(calls.tokens, [TOKEN]);
  assert.deepEqual(calls.profiles, [ID]);
  assert.deepEqual(calls.scopes, [{ assigneeUserId: ID }]);
  assert.equal(JSON.stringify(body).includes(TOKEN), false);
  assert.equal(JSON.stringify(body).includes(PRIVATE), false);
  assert.equal(JSON.stringify(body).includes('employeeId'), false);
});

for (const role of ['admin', 'manager', 'hr']) {
  test(`${role} task listing includes workspace and unassigned tasks`, async t => {
    const { request, calls } = await fixture(t, { user: { ...actor, role } });
    const response = await request();
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).tasks.map(task => task.id), [9, 8, 7, 6, 5]);
    assert.deepEqual(calls.scopes, [{ assigneeUserId: null }]);
  });
}

test('query filters normalize screen labels and apply before pagination', async t => {
  const { request, calls } = await fixture(t);
  const response = await request('?status=To%20Do&priority=High&search=%20PLANNING%20&limit=1');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.tasks.map(task => task.id), [7]);
  assert.deepEqual(calls.filters, [{ search: 'PLANNING', status: 'pending', priority: 'high',
    assigneeId: null, beforeId: null, limit: 1 }]);
});

test('HTTP cursors paginate visible rows without exposing a hidden task count', async t => {
  const { request } = await fixture(t);
  const first = await (await request('?limit=2')).json();
  assert.deepEqual(first.tasks.map(task => task.id), [9, 7]);
  assert.deepEqual(first.pagination, { limit: 2, hasMore: true, nextBeforeId: 7 });
  const second = await (await request(`?limit=2&beforeId=${first.pagination.nextBeforeId}`)).json();
  assert.deepEqual(second.tasks.map(task => task.id), [5]);
  assert.deepEqual(second.pagination, { limit: 2, hasMore: false, nextBeforeId: null });
});

test('an assignee filter narrows employee visibility instead of selecting another private account', async t => {
  const { request, calls } = await fixture(t);
  const body = await (await request(`?assigneeId=${OTHER_ID}&role=admin`)).json();
  assert.deepEqual(body.tasks.map(task => task.id), [7]);
  assert.equal(calls.filters[0].assigneeId, OTHER_ID);
  assert.equal(calls.scopes[0].assigneeUserId, ID);
});

test('an account with no visible assignments receives a normal empty page', async t => {
  const { request } = await fixture(t, { records: [data[1], data[3]] });
  const response = await request();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { tasks: [], pagination: { limit: 20, hasMore: false, nextBeforeId: null } });
});

test('missing, malformed, refresh-only and header/query credentials cannot authorize task reads', async t => {
  const { request, calls } = await fixture(t);
  for (const cookie of ['', `${ACCESS_COOKIE}=invalid`, 'officeflow_refresh=test-refresh',
    `${ACCESS_COOKIE}=${encodeURIComponent('j:{"role":"admin"}')}`]) {
    const response = await request(`?accessToken=${TOKEN}&role=admin`, { cookie, headers: { Authorization: `Bearer ${TOKEN}` } });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.code, 'UNAUTHENTICATED');
  }
  assert.equal(calls.builds, 0);
});

test('expired or revoked sessions return 401 without opening the task repository', async t => {
  const { request, calls } = await fixture(t, { sessionError: new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.') });
  const response = await request();
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, 'UNAUTHENTICATED');
  assert.equal(calls.builds, 0);
});

test('a stale manager identity cannot override a current employee role', async t => {
  const { request, calls } = await fixture(t, { user: { ...actor, role: 'manager' }, currentProfile: { ...profile } });
  const response = await request();
  assert.deepEqual((await response.json()).tasks.map(task => task.id), [9, 7, 5]);
  assert.equal(calls.scopes[0].assigneeUserId, ID);
});

test('current account deactivation or a missing profile denies reads after authentication', async t => {
  for (const currentProfile of [null, { ...profile, active: false }]) {
    const { request, calls } = await fixture(t, { currentProfile });
    const response = await request();
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, 'FORBIDDEN');
    assert.equal(calls.filters.length, 0);
  }
});

for (const query of ['?limit=101', '?limit=01', '?beforeId=01', '?status=Unknown', '?priority=Unknown',
  '?assigneeId=invalid', '?limit=1&limit=2', '?search=one&search=two', '?status=To%20Do&status=Completed']) {
  test(`invalid HTTP filters fail before repository initialization: ${query}`, async t => {
    const { request, calls } = await fixture(t);
    const response = await request(query);
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.ok(Object.keys(body.error.fieldErrors).length > 0);
    assert.equal(calls.builds, 0);
  });
}

test('Auth, repository-construction and query outages return safe 503 errors', async t => {
  for (const options of [{ sessionError: new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Authentication unavailable.', {}, { cause: new Error(PRIVATE) }) },
    { buildFailure: true }, { transactionFailure: true }]) {
    const { request } = await fixture(t, options);
    const response = await request();
    assert.equal(response.status, 503);
    const text = await response.text();
    assert.equal(JSON.parse(text).error.code, 'SERVICE_UNAVAILABLE');
    assert.equal(text.includes(PRIVATE), false);
    assert.equal(text.includes(TOKEN), false);
  }
});

test('unauthorized repository rows cannot leak through the page or its extra pagination row', async t => {
  const { request } = await fixture(t, { forcedRows: [data[0], data[1]] });
  const response = await request('?limit=1');
  assert.equal(response.status, 403);
  const body = await response.json();
  assert.equal(body.error.code, 'FORBIDDEN');
  assert.equal(body.tasks, undefined);
});

test('the HTTP allowlist discards extra service, pagination and task fields', async t => {
  const { request } = await fixture(t, { suppliedService: { async listTasks() {
    return { session: PRIVATE, tasks: [data[0]], pagination: { limit: 20, hasMore: false, nextBeforeId: null, private: PRIVATE } };
  } } });
  const response = await request();
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.equal(text.includes(PRIVATE), false);
  assert.equal(text.includes('employeeId'), false);
  assert.deepEqual(Object.keys(JSON.parse(text)), ['tasks', 'pagination']);
});

test('malformed service pagination cannot become a successful or partially serialized task response', async t => {
  for (const result of [undefined, { tasks: [] },
    { tasks: [data[0]], pagination: { limit: 20, hasMore: true, nextBeforeId: 9 } },
    { tasks: [], pagination: { limit: 20, hasMore: false, nextBeforeId: 9 } }]) {
    const { request } = await fixture(t, { suppliedService: { async listTasks() { return result; } } });
    const response = await request();
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'SERVICE_UNAVAILABLE');
  }
});

test('one task repository is reused without performing any reads during construction', async t => {
  const { request, calls } = await fixture(t);
  assert.equal(calls.builds, 0);
  await (await request()).body.cancel();
  await (await request()).body.cancel();
  assert.equal(calls.builds, 1);
  assert.equal(calls.transactions, 2);
});

test('task writes require JSON before any authentication or repository calls', async t => {
  const { request, calls } = await fixture(t);
  const response = await request('', { method: 'POST' });
  assert.equal(response.status, 415);
  assert.equal(calls.tokens.length, 0);
  assert.equal(calls.builds, 0);
});

test('task composition and anonymous reads leave actual credential modules unloaded', async () => {
  const sessions = createLazyAuthenticationService();
  const tasks = createTaskApiService({ sessions });
  await assert.rejects(tasks.listTasks(undefined, {}), { code: 'UNAUTHENTICATED' });
  await assert.rejects(tasks.listTasks('malformed', {}), { code: 'UNAUTHENTICATED' });
  await sessions.close();
  assert.equal(require.cache[require.resolve('../config/db')], undefined);
  assert.equal(require.cache[require.resolve('../config/supabase')], undefined);
});
