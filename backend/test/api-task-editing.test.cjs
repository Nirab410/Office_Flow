const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createApp } = require('../app');
const { createTaskRouter } = require('../api/task-router');
const { createTaskService } = require('../tasks/service');
const { ACCESS_COOKIE } = require('../api/session-cookies');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const MANAGER = '00000000-0000-4000-8000-000000000010';
const OLD = '00000000-0000-4000-8000-000000000001';
const NEW = '00000000-0000-4000-8000-000000000002';
const CO = '00000000-0000-4000-8000-000000000003';
const TOKEN = 'fake-editing-session';
const PRIVATE = 'PRIVATE_DATABASE_DIAGNOSTIC';
const actor = { id: MANAGER, name: 'Manager', email: 'manager@example.test', role: 'manager', active: true };
const profile = { id: MANAGER, name: 'Manager', role: 'Manager', active: true };
const initialTask = { id: 41, title: 'Monthly report', description: 'Original work.', createdBy: CO,
  status: 'in_progress', priority: 'medium', startDate: '2027-01-01', dueDate: '2027-01-10', internal: PRIVATE };
const assignment = (userId = OLD, id = 11) => ({ id, userId, name: userId === OLD ? 'Ayesha' : 'Nusrat', assignedBy: CO });
const input = { title: ' Updated report ', description: ' Updated work. ', assigneeId: NEW, priority: 'High', dueDate: '2027-01-11' };

async function fixture(t, { user = actor, currentProfile = profile, task = initialTask,
  assignments = [assignment()], targetOverride, failure, editLimit = 100, suppliedService } = {}) {
  const state = structuredClone({ task, assignments });
  const calls = { tokens: [], transactions: 0, writes: [], commits: 0, rollbacks: 0 };
  const targets = new Map([OLD, NEW, CO].map((id, index) => [id, { id, name: id === NEW ? 'Rafi' : id === OLD ? 'Ayesha' : 'Nusrat',
    employeeId: 17 + index, role: 'Employee', active: true, employmentStatus: 'active' }]));
  if (targetOverride !== undefined) targets.set(NEW, targetOverride);
  const tasks = createTaskService({ now: () => Date.UTC(2027, 0, 2, 12), sessions: { async verifySession(token) {
    calls.tokens.push(token);
    if (token !== TOKEN) throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.');
    return { user };
  } }, tasks: { async withTransaction(work) {
    calls.transactions++;
    const draft = structuredClone(state);
    const visible = ({ taskId, scope }) => draft.task?.id === taskId && (scope.assigneeUserId === null
      || draft.assignments.some(person => person.userId === scope.assigneeUserId));
    const record = () => ({ ...draft.task, assignees: draft.assignments.map(person => ({ id: person.userId,
      name: person.name, employeeId: 99, internal: PRIVATE })) });
    const store = {
      async lockUserProfile() { return currentProfile; },
      async lockVisibleTask(query) { return visible(query) ? { ...draft.task } : null; },
      async findVisibleTask(query) { return visible(query) ? record() : null; },
      async lockTaskAssignments() { return draft.assignments.map(person => ({ ...person })); },
      async lockAssignee(id) { return targets.get(id); },
      async updateTaskDetails(values) {
        calls.writes.push('details');
        Object.assign(draft.task, { title: values.title, description: values.description, priority: values.priority, dueDate: values.dueDate });
      },
      async removeAssignment({ assignmentId }) {
        calls.writes.push('remove');
        draft.assignments = draft.assignments.filter(person => person.id !== assignmentId);
      },
      async insertAssignment({ employeeId, assignedBy }) {
        if (failure === 'assignment') throw new Error(PRIVATE);
        calls.writes.push('insert');
        const person = [...targets.values()].find(candidate => candidate?.employeeId === employeeId);
        draft.assignments.push({ id: 100, userId: person.id, name: person.name, assignedBy });
      },
    };
    try {
      const result = await work(store);
      if (failure === 'commit') throw new Error(PRIVATE);
      Object.assign(state, draft);
      calls.commits++;
      return result;
    } catch (error) { calls.rollbacks++; throw error; }
  } } });
  const server = createApp({ apiRouter: createTaskRouter({ tasks: { ...tasks, ...suppliedService }, editLimit }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await stopped;
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = ({ id = '41', method = 'PATCH', body = input, headers = {} } = {}) => fetch(base + '/api/tasks/' + id, {
    method, headers: { Cookie: ACCESS_COOKIE + '=' + TOKEN,
      ...(method === 'PATCH' ? { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' } : {}), ...headers },
    ...(method === 'PATCH' ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5000),
  });
  return { request, state, calls };
}

test('PATCH editing commits details and reassignment, preserving creator, status and unrelated fields', async t => {
  const { request, state, calls } = await fixture(t);
  const response = await request({ body: { ...input, status: 'completed', role: 'admin', createdBy: NEW, startDate: '1900-01-01' } });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.task.title, 'Updated report');
  assert.equal(result.task.status, 'in_progress');
  assert.equal(result.task.createdBy, CO);
  assert.equal(result.task.startDate, initialTask.startDate);
  assert.deepEqual(result.task.assignees, [{ id: NEW, name: 'Rafi' }]);
  assert.equal(state.assignments[0].assignedBy, MANAGER);
  assert.deepEqual(calls.tokens, [TOKEN]);
  assert.deepEqual(calls.writes, ['details', 'remove', 'insert']);
  assert.equal(calls.commits, 1);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(JSON.stringify(result).includes(PRIVATE), false);
});

test('GET task returns a public record and employee scope hides another person’s task', async t => {
  const manager = await fixture(t);
  const response = await manager.request({ method: 'GET' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).task.id, 41);
  assert.equal(manager.calls.writes.length, 0);
  const employee = await fixture(t, { user: { ...actor, id: OLD, role: 'employee' }, currentProfile: { ...profile, id: OLD, role: 'Employee' } });
  assert.equal((await employee.request({ method: 'GET' })).status, 200);
  const hidden = await fixture(t, { user: { ...actor, role: 'employee' }, currentProfile: { ...profile, role: 'Employee' } });
  const missing = await fixture(t, { task: null });
  const first = await hidden.request({ method: 'GET' });
  const second = await missing.request({ method: 'GET' });
  assert.equal(first.status, 404);
  assert.equal(second.status, 404);
  assert.deepEqual(await first.json(), await second.json());
});

test('shared reassignment requires an explicit old assignee and preserves co-assignees', async t => {
  const { request, state, calls } = await fixture(t, { assignments: [assignment(), assignment(CO, 22)] });
  assert.equal((await request()).status, 409);
  assert.deepEqual(calls.writes, []);
  assert.equal((await request({ body: { ...input, replaceAssigneeId: OLD } })).status, 200);
  assert.deepEqual(state.assignments.map(person => person.userId), [CO, NEW]);
  assert.equal(state.assignments[0].assignedBy, CO);
});

test('unchanged shared assignments retain their rows; an existing co-assignee is not duplicated', async t => {
  const { request, state, calls } = await fixture(t, { assignments: [assignment(), assignment(CO, 22)] });
  assert.equal((await request({ body: { ...input, assigneeId: OLD } })).status, 200);
  assert.deepEqual(calls.writes, ['details']);
  assert.equal((await request({ body: { ...input, assigneeId: CO, replaceAssigneeId: OLD } })).status, 200);
  assert.deepEqual(state.assignments.map(person => person.userId), [CO]);
});

test('expired sessions, Employee/HR and a current role downgrade cannot edit', async t => {
  const anonymous = await fixture(t);
  assert.equal((await anonymous.request({ headers: { Cookie: '' } })).status, 401);
  assert.equal(anonymous.calls.transactions, 0);
  for (const role of ['employee', 'hr']) {
    const denied = await fixture(t, { user: { ...actor, role } });
    assert.equal((await denied.request({ body: { ...input, role: 'admin' } })).status, 403);
    assert.equal(denied.calls.transactions, 0);
  }
  const changed = await fixture(t, { currentProfile: { ...profile, role: 'Employee' } });
  assert.equal((await changed.request()).status, 403);
  assert.deepEqual(changed.calls.writes, []);
  const admin = await fixture(t, { user: { ...actor, role: 'admin' }, currentProfile: { ...profile, role: 'Admin' } });
  assert.equal((await admin.request()).status, 200);
});

test('invalid IDs and incomplete forms fail before a transaction; missing tasks return 404', async t => {
  const { request, calls } = await fixture(t);
  assert.equal((await request({ id: '01' })).status, 400);
  assert.equal((await request({ body: {} })).status, 400);
  assert.equal(calls.transactions, 0);
  const missing = await fixture(t, { task: null });
  assert.equal((await missing.request()).status, 404);
});

test('inactive targets and stale replacement choices fail before changing any fields', async t => {
  const inactive = await fixture(t, { targetOverride: null });
  const response = await inactive.request();
  assert.equal(response.status, 400);
  assert.ok((await response.json()).error.fieldErrors.assigneeId);
  assert.deepEqual(inactive.calls.writes, []);
  const stale = await fixture(t);
  assert.equal((await stale.request({ body: { ...input, replaceAssigneeId: CO } })).status, 409);
  assert.deepEqual(stale.calls.writes, []);
});

test('stored overdue dates can be kept, while new past dates and dates before start are denied', async t => {
  const overdue = await fixture(t, { task: { ...initialTask, startDate: '2026-12-01', dueDate: '2026-12-20' } });
  assert.equal((await overdue.request({ body: { ...input, dueDate: '2026-12-20' } })).status, 200);
  assert.equal((await overdue.request({ body: { ...input, dueDate: '2026-12-21' } })).status, 400);
  const futureStart = await fixture(t, { task: { ...initialTask, startDate: '2027-01-12' } });
  assert.equal((await futureStart.request()).status, 400);
  assert.deepEqual(futureStart.calls.writes, []);
});

test('JSON/origin guards and a separate edit limiter run before the service', async t => {
  const guarded = await fixture(t);
  assert.equal((await guarded.request({ headers: { Origin: 'https://untrusted.example' } })).status, 403);
  assert.equal((await guarded.request({ headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal(guarded.calls.tokens.length, 0);
  const limited = await fixture(t, { editLimit: 1 });
  assert.equal((await limited.request()).status, 200);
  const response = await limited.request();
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.equal(limited.calls.tokens.length, 1);
});

test('assignment/commit failures roll back details and assignments without exposing diagnostics', async t => {
  for (const failure of ['assignment', 'commit']) {
    const { request, state, calls } = await fixture(t, { failure });
    const response = await request();
    assert.equal(response.status, 503);
    assert.equal((await response.text()).includes(PRIVATE), false);
    assert.equal(state.task.title, initialTask.title);
    assert.deepEqual(state.assignments.map(person => person.userId), [OLD]);
    assert.equal(calls.rollbacks, 1);
    assert.equal(calls.commits, 0);
  }
});

test('incomplete editing/lookup results fail with a safe 503 response', async t => {
  const { request } = await fixture(t, { suppliedService: { async updateTask() { return {}; }, async getTask() { return {}; } } });
  for (const method of ['PATCH', 'GET']) assert.equal((await request({ method })).status, 503);
});
