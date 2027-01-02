const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createApp } = require('../app');
const { createTaskRouter } = require('../api/task-router');
const { createTaskService } = require('../tasks/service');
const { ACCESS_COOKIE } = require('../api/session-cookies');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = '00000000-0000-4000-8000-000000000010';
const TOKEN = 'fake-deletion-cookie';
const PRIVATE = 'PRIVATE_DATABASE_DIAGNOSTIC';
const actor = { id: ID, name: 'Manager', role: 'manager', active: true, email: 'manager@example.test' };
const profile = { id: ID, name: 'Manager', role: 'Manager', active: true };
const initialTask = { id: 41, title: 'Disposable task', status: 'pending', assignees: [] };

async function fixture(t, { user = actor, currentProfile = profile, task = initialTask,
  failure, deleteLimit = 100, suppliedService } = {}) {
  const state = { task: structuredClone(task) };
  const calls = { tokens: [], events: [], deletedIds: [] };
  const tasks = createTaskService({ sessions: { async verifySession(token) {
    calls.tokens.push(token);
    if (token !== TOKEN) throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.');
    return { user };
  } }, tasks: { async withTransaction(work) {
    calls.events.push('begin');
    const draft = structuredClone(state);
    const store = {
      async lockUserProfile() { calls.events.push('profile'); return currentProfile; },
      async lockVisibleTask({ taskId }) {
        calls.events.push('task');
        return draft.task?.id === taskId ? { ...draft.task } : null;
      },
      async lockTaskAssignments() { calls.events.push('assignments'); return []; },
      async deleteTask(taskId) {
        calls.events.push('delete');
        if (failure === 'delete') throw new Error(PRIVATE);
        calls.deletedIds.push(taskId);
        draft.task = null;
      },
      async findVisibleTask() { calls.events.push('lookup'); return failure === 'stillVisible' ? initialTask : draft.task; },
    };
    try {
      const result = await work(store);
      if (failure === 'commit') throw new Error(PRIVATE);
      state.task = draft.task;
      calls.events.push('commit');
      return result;
    } catch (error) { calls.events.push('rollback'); throw error; }
  } } });
  const server = createApp({ apiRouter: createTaskRouter({ tasks: { ...tasks, ...suppliedService }, deleteLimit }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await stopped;
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = ({ id = '41', body = {}, headers = {} } = {}) => fetch(base + '/api/tasks/' + id, {
    method: 'DELETE', headers: { Cookie: ACCESS_COOKIE + '=' + TOKEN,
      'Content-Type': 'application/json', Origin: 'http://localhost:5173', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  return { state, calls, request };
}

test('DELETE uses the cookie and route ID, returning a minimal result only after commit', async t => {
  const { request, calls, state } = await fixture(t);
  const response = await request({ body: { taskId: 99, id: 99, role: 'Admin', accessToken: 'forged' },
    headers: { Authorization: 'Bearer forged' } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { message: 'Task deleted.', taskId: 41 });
  assert.deepEqual(calls.tokens, [TOKEN]);
  assert.deepEqual(calls.deletedIds, [41]);
  assert.deepEqual(calls.events, ['begin', 'profile', 'task', 'assignments', 'delete', 'lookup', 'commit']);
  assert.equal(state.task, null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
});

test('an administrator can delete; Employee and HR requests fail before a transaction', async t => {
  const admin = await fixture(t, { user: { ...actor, role: 'admin' }, currentProfile: { ...profile, role: 'Admin' } });
  assert.equal((await admin.request()).status, 200);
  for (const role of ['employee', 'hr']) {
    const denied = await fixture(t, { user: { ...actor, role } });
    assert.equal((await denied.request({ body: { role: 'admin' } })).status, 403);
    assert.deepEqual(denied.calls.events, []);
    assert.ok(denied.state.task);
  }
});

test('missing/expired credentials cannot invoke deletion using claimed body/header credentials', async t => {
  const { request, calls } = await fixture(t);
  const response = await request({ headers: { Cookie: '', Authorization: 'Bearer ' + TOKEN }, body: { accessToken: TOKEN } });
  assert.equal(response.status, 401);
  assert.deepEqual(calls.events, []);
});

test('current role downgrades, disabled accounts and removed profiles prevent deletion', async t => {
  for (const currentProfile of [{ ...profile, role: 'Employee' }, { ...profile, active: false }, null]) {
    const { request, calls, state } = await fixture(t, { currentProfile });
    assert.equal((await request()).status, 403);
    assert.deepEqual(calls.deletedIds, []);
    assert.ok(calls.events.includes('rollback'));
    assert.ok(state.task);
  }
});

test('invalid IDs fail before a transaction even when the body supplies a valid task ID', async t => {
  const { request, calls } = await fixture(t);
  for (const id of ['0', '01', '-1', '2147483648', 'NaN']) {
    const response = await request({ id, body: { taskId: 41 } });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, ERROR_CODES.VALIDATION_ERROR);
  }
  assert.deepEqual(calls.events, []);
});

test('missing tasks and a second deletion return 404 without another delete', async t => {
  const missing = await fixture(t, { task: null });
  assert.equal((await missing.request()).status, 404);
  assert.deepEqual(missing.calls.deletedIds, []);
  const repeated = await fixture(t);
  assert.equal((await repeated.request()).status, 200);
  const response = await repeated.request();
  assert.equal(response.status, 404);
  assert.deepEqual(repeated.calls.deletedIds, [41]);
});

test('Origin/JSON guards reject untrusted deletion before authentication', async t => {
  const { request, calls } = await fixture(t);
  assert.equal((await request({ headers: { Origin: 'https://untrusted.example' } })).status, 403);
  assert.equal((await request({ headers: { Origin: 'null' } })).status, 403);
  assert.equal((await request({ headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal(calls.tokens.length, 0);
});

test('a separate deletion limiter returns 429 with Retry-After', async t => {
  const { request, calls } = await fixture(t, { deleteLimit: 2 });
  assert.equal((await request()).status, 200);
  assert.equal((await request()).status, 404);
  const response = await request();
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.equal(calls.tokens.length, 2);
});

test('database/commit/inconsistent-reload failures return safe 503 and roll back', async t => {
  for (const failure of ['delete', 'commit', 'stillVisible']) {
    const { request, calls, state } = await fixture(t, { failure });
    const response = await request();
    assert.equal(response.status, 503);
    assert.equal((await response.text()).includes(PRIVATE), false);
    assert.ok(state.task);
    assert.ok(calls.events.includes('rollback'));
    assert.equal(calls.events.includes('commit'), false);
  }
});

test('serialization rejects missing/wrong task IDs and does not leak service diagnostics', async t => {
  for (const result of [null, {}, { taskId: 42 }]) {
    const { request } = await fixture(t, { suppliedService: { async deleteTask() { return result; } } });
    assert.equal((await request()).status, 503);
  }
  const { request } = await fixture(t, { suppliedService: { async deleteTask() {
    return { taskId: 41, message: PRIVATE, internal: PRIVATE };
  } } });
  assert.deepEqual(await (await request()).json(), { message: 'Task deleted.', taskId: 41 });
});
