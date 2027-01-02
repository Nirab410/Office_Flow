const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createApp } = require('../app');
const { createTaskRouter } = require('../api/task-router');
const { createTaskService } = require('../tasks/service');
const { ACCESS_COOKIE } = require('../api/session-cookies');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = '00000000-0000-4000-8000-000000000010';
const OTHER = '00000000-0000-4000-8000-000000000001';
const TOKEN = 'fake-status-session';
const PRIVATE = 'PRIVATE_DATABASE_DIAGNOSTIC';
const actor = { id: ID, name: 'Ayesha', email: 'ayesha@example.test', role: 'employee', active: true };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const initialTask = { id: 41, title: 'Monthly report', description: 'Prepare report.', createdBy: OTHER,
  status: 'pending', priority: 'high', startDate: null, dueDate: '2027-01-10',
  assignees: [{ id: ID, name: 'Ayesha', employeeId: 17 }], internal: PRIVATE };

// The real service handles authentication/policies; a fake transactional store avoids live data.
async function fixture(t, { user = actor, currentProfile = profile, task = initialTask,
  failUpdate = false, failCommit = false, statusLimit = 100, suppliedService } = {}) {
  const state = { task: structuredClone(task) };
  const calls = { tokens: [], transactions: 0, updates: [], commits: 0, rollbacks: 0 };
  const tasks = createTaskService({ sessions: { async verifySession(token) {
    calls.tokens.push(token);
    if (token !== TOKEN) throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.');
    return { user };
  } }, tasks: { async withTransaction(work) {
    calls.transactions++;
    const draft = structuredClone(state.task);
    const visible = ({ taskId, scope }) => draft?.id === taskId
      && (scope.assigneeUserId === null || draft.assignees.some(person => person.id === scope.assigneeUserId));
    const store = {
      async lockUserProfile() { return currentProfile; },
      async lockVisibleTask(input) { return visible(input) ? { id: draft.id, status: draft.status } : null; },
      async lockTaskAssignments() { return draft.assignees.map((person, index) => ({ id: index + 1, userId: person.id })); },
      async updateTaskStatus(input) {
        if (failUpdate) throw new Error(PRIVATE);
        calls.updates.push(input);
        draft.status = input.status;
      },
      async findVisibleTask(input) { return visible(input) ? draft : null; },
    };
    try {
      const result = await work(store);
      if (failCommit) throw new Error(PRIVATE);
      state.task = draft;
      calls.commits++;
      return result;
    } catch (error) { calls.rollbacks++; throw error; }
  } } });
  const server = createApp({ apiRouter: createTaskRouter({ tasks: { ...tasks, ...suppliedService }, statusLimit }) })
    .listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await stopped;
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = (body = { status: 'in_progress' }, { id = '41', headers = {} } = {}) => fetch(base + '/api/tasks/' + id + '/status', {
    method: 'PATCH', headers: { Cookie: ACCESS_COOKIE + '=' + TOKEN,
      'Content-Type': 'application/json', Origin: 'http://localhost:5173', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  return { state, calls, request };
}

test('PATCH status authenticates the cookie, commits once, and returns only public task fields', async t => {
  const { request, state, calls } = await fixture(t);
  const response = await request({ status: 'In Progress', title: 'Forged edit', role: 'admin',
    accessToken: 'forged', assigneeId: OTHER, previousStatus: 'cancelled' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(calls.tokens, [TOKEN]);
  assert.deepEqual(calls.updates, [{ taskId: 41, status: 'in_progress', previousStatus: 'pending' }]);
  assert.equal(calls.commits, 1);
  assert.equal(state.task.status, 'in_progress');
  assert.equal(state.task.title, initialTask.title);
  const result = await response.json();
  assert.deepEqual(result.task.assignees, [{ id: ID, name: 'Ayesha' }]);
  assert.equal(result.task.status, 'in_progress');
  assert.equal(JSON.stringify(result).includes(PRIVATE), false);
  assert.equal(JSON.stringify(result).includes('employeeId'), false);
  assert.equal(response.headers.get('set-cookie'), null);
});

test('an assigned employee can reopen completed/shared work without changing assignments', async t => {
  const task = { ...initialTask, status: 'completed', assignees: [{ id: OTHER, name: 'Hasan' }, ...initialTask.assignees] };
  const { request, state } = await fixture(t, { task });
  assert.equal((await request({ status: 'pending' })).status, 200);
  assert.deepEqual(state.task.assignees, task.assignees);
});

test('employee cancellation and reopening cancelled work are forbidden without a write', async t => {
  for (const [stored, desired] of [['pending', 'cancelled'], ['cancelled', 'pending']]) {
    const { request, calls, state } = await fixture(t, { task: { ...initialTask, status: stored } });
    assert.equal((await request({ status: desired, role: 'admin' })).status, 403);
    assert.equal(calls.updates.length, 0);
    assert.equal(calls.rollbacks, 1);
    assert.equal(state.task.status, stored);
  }
});

test('managers and admins can cancel and reopen tasks outside their assignments', async t => {
  for (const [role, databaseRole] of [['manager', 'Manager'], ['admin', 'Admin']]) {
    const { request, state } = await fixture(t, { user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole },
      task: { ...initialTask, assignees: [] } });
    assert.equal((await request({ status: 'cancelled' })).status, 200);
    assert.equal(state.task.status, 'cancelled');
    assert.equal((await request({ status: 'pending' })).status, 200);
    assert.equal(state.task.status, 'pending');
  }
});

test('missing sessions and HR fail before a transaction; current role and active state are checked again', async t => {
  const anonymous = await fixture(t);
  assert.equal((await anonymous.request({ status: 'completed' }, { headers: { Cookie: '' } })).status, 401);
  assert.equal(anonymous.calls.transactions, 0);
  const hr = await fixture(t, { user: { ...actor, role: 'hr' } });
  assert.equal((await hr.request()).status, 403);
  assert.equal(hr.calls.transactions, 0);
  for (const currentProfile of [{ ...profile, role: 'HR' }, { ...profile, active: false }]) {
    const current = await fixture(t, { user: { ...actor, role: 'manager' }, currentProfile });
    assert.equal((await current.request()).status, 403);
    assert.equal(current.calls.updates.length, 0);
  }
});

test('missing and unassigned tasks share the same 404 response', async t => {
  const missing = await fixture(t, { task: null });
  const hidden = await fixture(t, { task: { ...initialTask, assignees: [{ id: OTHER, name: 'Hasan' }] } });
  const first = await missing.request();
  const second = await hidden.request();
  assert.equal(first.status, 404);
  assert.equal(second.status, 404);
  assert.deepEqual(await first.json(), await second.json());
  assert.equal(hidden.calls.updates.length, 0);
});

test('invalid route IDs and status values fail before obtaining a transaction', async t => {
  const { request, calls } = await fixture(t);
  for (const [id, body] of [['01', { status: 'completed' }], ['2147483648', { status: 'completed' }],
    ['41', {}], ['41', null], ['41', { status: 'Done' }]]) {
    const response = await request(body, { id });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, ERROR_CODES.VALIDATION_ERROR);
  }
  assert.equal(calls.transactions, 0);
});

test('repeating an allowed current status succeeds without another database update', async t => {
  const { request, calls } = await fixture(t);
  assert.equal((await request({ status: 'pending' })).status, 200);
  assert.equal(calls.updates.length, 0);
  assert.equal(calls.commits, 1);
});

test('cross-site and non-JSON status requests fail before authentication', async t => {
  const { request, calls } = await fixture(t);
  assert.equal((await request({}, { headers: { Origin: 'https://untrusted.example' } })).status, 403);
  assert.equal((await request({}, { headers: { Origin: 'null' } })).status, 403);
  assert.equal((await request({}, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal(calls.tokens.length, 0);
});

test('status requests have a separate bounded rate limit and Retry-After response', async t => {
  const { request, calls } = await fixture(t, { statusLimit: 2 });
  assert.equal((await request()).status, 200);
  assert.equal((await request()).status, 200);
  const limited = await request();
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await limited.json()).error.code, ERROR_CODES.RATE_LIMITED);
  assert.equal(calls.tokens.length, 2);
});

test('update and commit failures roll back and expose no database diagnostics', async t => {
  for (const failure of [{ failUpdate: true }, { failCommit: true }]) {
    const { request, state, calls } = await fixture(t, failure);
    const response = await request();
    assert.equal(response.status, 503);
    assert.equal(calls.commits, 0);
    assert.equal(calls.rollbacks, 1);
    assert.equal(state.task.status, 'pending');
    assert.equal((await response.text()).includes(PRIVATE), false);
  }
});

test('an incomplete service result is a safe 503 rather than a success response', async t => {
  const { request } = await fixture(t, { suppliedService: { async updateTaskStatus() { return { task: null }; } } });
  const response = await request();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, ERROR_CODES.SERVICE_UNAVAILABLE);
});
