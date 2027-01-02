const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createApp } = require('../app');
const { createTaskRouter } = require('../api/task-router');
const { createTaskApiService } = require('../api/task-service');
const { createTaskRepository } = require('../repositories/tasks');
const { ACCESS_COOKIE } = require('../api/session-cookies');
const { validateTaskAssigneeListInput } = require('../tasks/validation');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = '00000000-0000-4000-8000-000000000010';
const PERSON = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const TOKEN = 'test-only-manager-cookie';
const PRIVATE = 'PRIVATE_DATABASE_DIAGNOSTIC';
const now = Date.UTC(2027, 0, 2, 12);
const input = { title: '  Monthly report  ', description: '  Prepare department report.  ',
  assigneeId: PERSON, priority: 'High', dueDate: '2027-01-10' };
const actor = { id: ID, name: 'Manager', email: 'manager@example.test', role: 'manager', active: true };
const profile = { id: ID, name: 'Manager', role: 'Manager', active: true };
const person = (id, values = {}) => ({ id, name: id === PERSON ? 'Ayesha' : 'Hasan', employeeId: id === PERSON ? 17 : 18,
  role: 'Employee', active: true, employmentStatus: 'active', salary: PRIVATE, ...values });

async function fixture(t, { verifiedUser = { ...actor }, currentProfile = { ...profile },
  people = [person(PERSON), person(OTHER)], assignmentFailure = false, commitFailure = false,
  createLimit = 100, suppliedService } = {}) {
  const state = { tasks: [], assignments: [], people, profile: currentProfile };
  const calls = { tokens: [], queries: [], releases: [], builds: 0 };
  let draft;
  let sequence = 10;
  const repository = createTaskRepository({ db: { async connect() {
    return { async query(sql, params) {
      const text = sql.replace(/\s+/g, ' ').trim();
      calls.queries.push({ text, params });
      if (text === 'BEGIN') { draft = { tasks: [...state.tasks], assignments: [...state.assignments] }; return { rows: [] }; }
      if (text === 'COMMIT') {
        if (commitFailure) throw new Error(PRIVATE);
        state.tasks = draft.tasks;
        state.assignments = draft.assignments;
        return { rows: [] };
      }
      if (text === 'ROLLBACK' || text.startsWith('SET LOCAL')) return { rows: [] };
      if (text.includes('application_role.role_name = ANY')) {
        const [search, afterId, limit, roles] = params;
        return { rows: state.people.filter(value => value.active === true && value.employmentStatus === 'active'
          && Number.isInteger(value.employeeId) && value.employeeId > 0 && roles.includes(value.role)
          && (afterId === null || value.id > afterId) && (!search || value.name.toLowerCase().includes(search.toLowerCase())))
          .sort((left, right) => left.id.localeCompare(right.id)).slice(0, limit) };
      }
      if (text.includes('JOIN public.employees AS employee')) {
        return { rows: state.people.filter(value => value.id === params[0] && value.employeeId !== null) };
      }
      if (text.includes('FROM public.app_users AS profile')) return { rows: state.profile ? [state.profile] : [] };
      if (text.startsWith('INSERT INTO public.tasks')) {
        const [title, description, createdBy, priority, dueDate] = params;
        const task = { id: sequence++, title, description, createdBy, priority, dueDate, status: 'pending', startDate: null };
        draft.tasks.push(task);
        return { rowCount: 1, rows: [task] };
      }
      if (text.startsWith('INSERT INTO public.task_assignments')) {
        if (assignmentFailure) throw new Error(PRIVATE);
        draft.assignments.push({ taskId: params[0], employeeId: params[1], assignedBy: params[2] });
        return { rowCount: 1, rows: [{ id: 1 }] };
      }
      throw new Error('Unexpected fixture query: ' + text);
    }, release(error) { calls.releases.push(error); } };
  } } });
  const sessions = { async verifySession(token) {
    calls.tokens.push(token);
    if (token !== TOKEN) throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.');
    return { user: verifiedUser };
  } };
  const tasks = createTaskApiService({ sessions, now: () => now, buildRepository() { calls.builds++; return repository; } });
  const server = createApp({ apiRouter: createTaskRouter({ tasks: { ...tasks, ...suppliedService }, createLimit }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await stopped;
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  function request(path = '/api/tasks', { method = 'POST', body = input, headers = {} } = {}) {
    return fetch(base + path, { method, headers: { Cookie: ACCESS_COOKIE + '=' + TOKEN,
      ...(method === 'POST' ? { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' } : {}), ...headers },
      ...(method === 'POST' ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5000) });
  }
  return { request, calls, state };
}

test('HTTP task creation commits the task and verified assignment before returning 201', async t => {
  const { request, calls, state } = await fixture(t);
  const response = await request('/api/tasks', { body: { ...input, role: 'Admin', creatorId: PERSON,
    employeeId: 999, assignedBy: PERSON, status: 'completed', assigneeName: 'Forged name' } });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.deepEqual(body, { task: { id: 10, title: 'Monthly report', description: 'Prepare department report.',
    createdBy: ID, priority: 'high', dueDate: input.dueDate, status: 'pending', startDate: null,
    assignees: [{ id: PERSON, name: 'Ayesha' }] } });
  assert.deepEqual(state.assignments, [{ taskId: 10, employeeId: 17, assignedBy: ID }]);
  assert.equal(state.tasks.length, 1);
  assert.equal(calls.queries.at(-1).text, 'COMMIT');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(JSON.stringify(body).includes(TOKEN), false);
});

test('assignment and commit failures cannot report success or expose database diagnostics', async t => {
  for (const failure of ['assignmentFailure', 'commitFailure']) {
    const { request, calls, state } = await fixture(t, { [failure]: true });
    const response = await request();
    assert.equal(response.status, 503);
    const text = await response.text();
    assert.equal(JSON.parse(text).error.code, 'SERVICE_UNAVAILABLE');
    assert.equal(text.includes(PRIVATE), false);
    assert.equal(calls.queries.at(-1).text, 'ROLLBACK');
    assert.equal(state.tasks.length, 0);
    assert.equal(state.assignments.length, 0);
    assert.equal(calls.releases.length, 1);
  }
});

for (const role of ['employee', 'hr']) {
  test(role + ' cannot create tasks or list the assignment directory', async t => {
    const { request, calls } = await fixture(t, { verifiedUser: { ...actor, role } });
    const create = await request();
    assert.equal(create.status, 403);
    await create.body.cancel();
    const people = await request('/api/tasks/assignees', { method: 'GET' });
    assert.equal(people.status, 403);
    await people.body.cancel();
    assert.equal(calls.builds, 0);
  });
}

test('a database role downgrade during a request prevents both creation and directory access', async t => {
  const { request, state } = await fixture(t, { currentProfile: { ...profile, role: 'Employee' } });
  for (const [path, method] of [['/api/tasks', 'POST'], ['/api/tasks/assignees', 'GET']]) {
    const response = await request(path, { method });
    assert.equal(response.status, 403);
    await response.body.cancel();
  }
  assert.equal(state.tasks.length, 0);
});

test('invalid forms and expired sessions fail before creating the task repository', async t => {
  const { request, calls } = await fixture(t);
  const invalid = await request('/api/tasks', { body: { ...input, title: '', description: '', assigneeId: 'invalid', dueDate: '2026-01-01' } });
  assert.equal(invalid.status, 400);
  const fields = (await invalid.json()).error.fieldErrors;
  assert.deepEqual(Object.keys(fields).sort(), ['assigneeId', 'description', 'dueDate', 'title']);
  const anonymous = await request('/api/tasks', { headers: { Cookie: '' } });
  assert.equal(anonymous.status, 401);
  await anonymous.body.cancel();
  assert.equal(calls.builds, 0);
});

for (const values of [{ active: false }, { employmentStatus: 'inactive' }, { employeeId: null }, { role: 'Owner' }]) {
  test('ineligible or missing employee setup cannot receive an assignment: ' + JSON.stringify(values), async t => {
    const { request, state } = await fixture(t, { people: [person(PERSON, values)] });
    const response = await request();
    assert.equal(response.status, 400);
    assert.ok((await response.json()).error.fieldErrors.assigneeId);
    assert.equal(state.tasks.length, 0);
    assert.equal(state.assignments.length, 0);
  });
}

test('all browser write guards run before Auth/database access', async t => {
  const { request, calls } = await fixture(t);
  for (const headers of [{ Origin: 'https://untrusted.example' }, { Origin: 'null' },
    { Origin: '', 'Sec-Fetch-Site': 'cross-site' }, { 'Content-Type': 'text/plain' }]) {
    const response = await request('/api/tasks', { headers });
    assert.equal(response.status, headers['Content-Type'] ? 415 : 403);
    await response.body.cancel();
  }
  assert.equal(calls.tokens.length, 0);
  assert.equal(calls.builds, 0);
});

test('creation rate limits stop extra writes and provide a retry interval', async t => {
  const { request, state } = await fixture(t, { createLimit: 2 });
  await (await request()).body.cancel();
  await (await request()).body.cancel();
  const response = await request();
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.equal(state.tasks.length, 2);
});

test('the eligible directory exposes public IDs/names only and applies bounded SQL filters', async t => {
  const { request, calls } = await fixture(t, { people: [person(PERSON), person(OTHER),
    person('00000000-0000-4000-8000-000000000003', { active: false }),
    person('00000000-0000-4000-8000-000000000004', { employmentStatus: 'inactive' })] });
  const response = await request('/api/tasks/assignees?limit=1&role=employee&scope=all', { method: 'GET' });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, { assignees: [{ id: PERSON, name: 'Ayesha' }], pagination: { limit: 1, hasMore: true, nextAfterId: PERSON } });
  assert.equal(JSON.stringify(body).includes(PRIVATE), false);
  assert.equal(JSON.stringify(body).includes('employeeId'), false);
  const next = await request('/api/tasks/assignees?limit=1&afterId=' + PERSON, { method: 'GET' });
  assert.deepEqual(await next.json(), { assignees: [{ id: OTHER, name: 'Hasan' }], pagination: { limit: 1, hasMore: false, nextAfterId: null } });
  const query = calls.queries.find(value => value.text.includes('application_role.role_name = ANY'));
  assert.deepEqual(query.params, ['', null, 2, ['Admin', 'Manager', 'HR', 'Employee']]);
  assert.match(query.text, /profile.is_active = TRUE AND employee.employment_status = 'active'/);
});

test('directory search is literal and request text remains a bound parameter', async t => {
  const { request, calls } = await fixture(t);
  const search = "%' OR true; --";
  const response = await request('/api/tasks/assignees?search=' + encodeURIComponent(search), { method: 'GET' });
  assert.deepEqual((await response.json()).assignees, []);
  const query = calls.queries.find(value => value.text.includes('application_role.role_name = ANY'));
  assert.equal(query.params[0], search);
  assert.equal(query.text.includes(search), false);
});

test('invalid directory filters return field errors before repository initialization', async t => {
  const { request, calls } = await fixture(t);
  for (const query of ['?limit=101', '?afterId=invalid', '?search=one&search=two', '?limit=1&limit=2']) {
    const response = await request('/api/tasks/assignees' + query, { method: 'GET' });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
  }
  assert.equal(calls.builds, 0);
});

test('directory validation supplies bounded defaults and combines invalid fields', () => {
  assert.deepEqual(validateTaskAssigneeListInput({ role: 'Admin' }), { search: '', limit: 50, afterId: null });
  assert.throws(() => validateTaskAssigneeListInput({ search: [], limit: 500, afterId: 'bad' }), error =>
    error.code === 'VALIDATION_ERROR' && Object.keys(error.fieldErrors).sort().join(',') === 'afterId,limit,search');
  assert.throws(() => validateTaskAssigneeListInput({ limit: null }), { code: 'VALIDATION_ERROR' });
});

test('response allowlists remove unexpected service fields from creation and directory payloads', async t => {
  const { request } = await fixture(t, { suppliedService: {
    async createTask() { return { task: { id: 10, ...input, createdBy: ID, status: 'pending', startDate: null,
      assignees: [person(PERSON)], private: PRIVATE }, session: PRIVATE }; },
    async listTaskAssignees() { return { assignees: [person(PERSON)],
      pagination: { limit: 50, hasMore: false, nextAfterId: null, internal: PRIVATE }, session: PRIVATE }; },
  } });
  const created = await request();
  assert.equal(created.status, 201);
  assert.equal((await created.text()).includes(PRIVATE), false);
  const people = await request('/api/tasks/assignees', { method: 'GET' });
  assert.equal(people.status, 200);
  assert.equal((await people.text()).includes(PRIVATE), false);
});
