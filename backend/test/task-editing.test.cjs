const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createTaskRepository } = require('../repositories/tasks');
const { createTaskService } = require('../tasks/service');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const MANAGER = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OLD = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const NEW = '4eb8e251-452e-4c63-977d-99b928f82136';
const CO = 'ba568481-e124-4563-a7bf-d2cdad73647a';
const NOW = Date.parse('2026-12-12T12:00:00Z');
const actor = { id: MANAGER, role: 'manager', active: true, email: 'manager@example.com' };
const profile = { id: MANAGER, role: 'Manager', active: true, name: 'Manager' };
const task = { id: 41, title: 'Old report', description: 'Original work', createdBy: CO, priority: 'medium',
  status: 'in_progress', startDate: '2026-12-01', dueDate: '2026-12-20' };
const oldAssignment = { id: 11, userId: OLD, employeeId: 17, name: 'Ayesha', assignedBy: CO, assignedAt: '2026-12-01' };
const coAssignment = { id: 22, userId: CO, employeeId: 19, name: 'Nusrat', assignedBy: CO, assignedAt: '2026-12-01' };
const form = { title: ' Updated report ', description: ' Updated work ', assigneeId: NEW, priority: 'High', dueDate: '2026-12-25' };
const hasCode = code => error => error instanceof AppError && error.code === code;

function fixture({ user = actor, currentProfile = profile, storedTask = task, assignments = [oldAssignment],
  targetOverride, sessionError, failures = {}, missingWrite, missingRead = false, omitCoassignee = false,
  clock = () => NOW, usersByToken, profilesById, onLockAttempt, afterTaskLock } = {}) {
  const state = { task: structuredClone(storedTask), assignments: structuredClone(assignments) };
  const targets = new Map([
    [OLD, { ...oldAssignment, id: OLD, role: 'Employee', active: true, employmentStatus: 'active' }],
    [NEW, { id: NEW, employeeId: 18, name: 'Rafi', role: 'Employee', active: true, employmentStatus: 'active' }],
    [CO, { ...coAssignment, id: CO, role: 'HR', active: true, employmentStatus: 'active' }],
  ]);
  if (targetOverride !== undefined) targets.set(NEW, targetOverride);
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
          : text.startsWith('SELECT task.id, task.status') ? 'lockTask'
            : text.startsWith('SELECT assignment.id') ? 'assignments'
              : text.startsWith('SELECT employee.id AS') ? 'assignee'
                : text.startsWith('UPDATE public.tasks SET title') ? 'details'
                  : text.startsWith('UPDATE public.tasks SET status') ? 'status'
                    : text.startsWith('DELETE FROM public.task_assignments') ? 'remove'
                      : text.startsWith('INSERT INTO public.task_assignments') ? 'insert'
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
          const visible = pending.task && pending.task.id === params[0]
            && (params[1] === null || pending.assignments.some(assignment => assignment.userId === params[1]));
          return { rows: visible ? [{ ...pending.task }] : [] };
        }
        if (step === 'assignments') return { rows: pending.assignments.map(row => ({ id: row.id, userId: row.userId })) };
        if (step === 'assignee') { const row = targets.get(params[0]); return { rows: row ? [row] : [] }; }
        if (step === 'details') {
          if (missingWrite === step) return { rowCount: 0, rows: [] };
          Object.assign(pending.task, { title: params[1], description: params[2], priority: params[3], dueDate: params[4] });
          return { rowCount: 1, rows: [{ id: params[0] }] };
        }
        if (step === 'status') {
          if (pending.task.status !== params[2]) return { rowCount: 0, rows: [] };
          pending.task.status = params[1];
          return { rowCount: 1, rows: [{ id: params[0] }] };
        }
        if (step === 'remove') {
          if (missingWrite === step) return { rowCount: 0, rows: [] };
          const exists = pending.task.id === params[1] && pending.assignments.some(row => row.id === params[0]);
          if (!exists) return { rowCount: 0, rows: [] };
          pending.assignments = pending.assignments.filter(row => row.id !== params[0]);
          return { rowCount: 1, rows: [{ id: params[0] }] };
        }
        if (step === 'insert') {
          if (missingWrite === step) return { rowCount: 0, rows: [] };
          const target = [...targets.values()].find(row => row?.employeeId === params[1]);
          pending.assignments.push({ id: 100, userId: target.id, employeeId: target.employeeId,
            name: target.name, assignedBy: params[2], assignedAt: 'new-assignment' });
          return { rowCount: 1, rows: [{ id: 100 }] };
        }
        if (step === 'get') {
          const visible = pending.task && (params[1] === null || pending.assignments.some(row => row.userId === params[1]));
          const assignees = pending.assignments.filter(row => !omitCoassignee || row.userId !== CO)
            .map(row => ({ id: row.userId, name: row.name, employeeId: row.employeeId }));
          return { rows: missingRead || !visible ? [] : [{ ...pending.task, assignees, privateDiagnostic: 'private data' }] };
        }
        if (step === 'COMMIT') { if (pending) Object.assign(state, pending); releaseLock(); }
        if (step === 'ROLLBACK') { pending = undefined; releaseLock(); }
        return { rows: [] };
      },
      release(error) { calls.releases.push(error); releaseLock(); },
    };
  }, async query() { assert.fail('editing requires a transaction client'); } } });
  const service = createTaskService({ tasks: repository, now: clock, sessions: { async verifySession(token) {
    calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user: usersByToken ? usersByToken[token] : user };
  } } });
  return { service, calls, state };
}

test('a manager edits details and reassigns one task atomically with the authenticated assigning identity', async () => {
  const { service, calls, state } = fixture();
  const result = await service.updateTask('private-token', '41', form);
  assert.equal(result.task.title, 'Updated report');
  assert.equal(result.task.description, 'Updated work');
  assert.equal(result.task.priority, 'high');
  assert.equal(result.task.status, 'in_progress');
  assert.equal(result.task.createdBy, CO);
  assert.deepEqual(result.task.assignees, [{ id: NEW, name: 'Rafi' }]);
  assert.equal(state.assignments[0].assignedBy, MANAGER);
  assert.deepEqual(calls.events, ['connect', 'BEGIN', 'timeout', 'profile', 'lockTask', 'assignments', 'assignee', 'details', 'remove', 'insert', 'get', 'COMMIT']);
  assert.deepEqual(calls.tokens, ['private-token']);
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.equal(JSON.stringify(result).includes('employeeId'), false);
});

test('an unchanged assignee keeps assignment history and performs no delete/insert', async () => {
  const { service, state, calls } = fixture();
  await service.updateTask('token', 41, { ...form, assigneeId: OLD });
  assert.deepEqual(state.assignments, [oldAssignment]);
  assert.equal(calls.events.includes('remove'), false);
  assert.equal(calls.events.includes('insert'), false);
});

test('editing a shared task with an existing assignee preserves all co-assignees', async () => {
  const { service, state } = fixture({ assignments: [oldAssignment, coAssignment] });
  await service.updateTask('token', 41, { ...form, assigneeId: OLD });
  assert.deepEqual(state.assignments, [oldAssignment, coAssignment]);
});

test('shared-task reassignment requires an explicit source and preserves unrelated assignment history', async () => {
  const { service, state } = fixture({ assignments: [oldAssignment, coAssignment] });
  await service.updateTask('token', 41, { ...form, replaceAssigneeId: OLD });
  assert.deepEqual(state.assignments.find(row => row.userId === CO), coAssignment);
  assert.deepEqual(state.assignments.map(row => row.userId).sort(), [NEW, CO].sort());
});

test('an ambiguous or stale replacement is a conflict and cannot change details or assignments', async () => {
  for (const extra of [{}, { replaceAssigneeId: MANAGER }]) {
    const { service, state, calls } = fixture({ assignments: [oldAssignment, coAssignment] });
    await assert.rejects(service.updateTask('token', 41, { ...form, ...extra }), hasCode(ERROR_CODES.CONFLICT));
    assert.equal(state.task.title, task.title);
    assert.deepEqual(state.assignments, [oldAssignment, coAssignment]);
    assert.equal(calls.events.includes('details'), false);
  }
});

test('replacing one assignee with an already assigned co-assignee avoids duplicate rows', async () => {
  const { service, state, calls } = fixture({ assignments: [oldAssignment, coAssignment] });
  await service.updateTask('token', 41, { ...form, assigneeId: CO, replaceAssigneeId: OLD });
  assert.deepEqual(state.assignments, [coAssignment]);
  assert.equal(calls.events.includes('insert'), false);
});

test('an unassigned legacy task can receive an active assignee during editing', async () => {
  const { service, state } = fixture({ assignments: [] });
  await service.updateTask('token', 41, form);
  assert.equal(state.assignments[0].userId, NEW);
});

test('SQL binds detail values and deletes only the selected assignment for the locked task', async () => {
  const { service, calls, state } = fixture();
  const title = "Report'); DELETE FROM tasks; --";
  await service.updateTask('token', 41, { ...form, title, createdBy: MANAGER, status: 'completed', startDate: '2020-01-01', assignedBy: OLD });
  const details = calls.queries.find(query => query.step === 'details');
  assert.deepEqual(details.params, [41, title, 'Updated work', 'high', '2026-12-25']);
  assert.equal(details.sql.includes(title), false);
  assert.equal(/SET status|created_by\s*=|start_date\s*=/.test(details.sql), false);
  assert.deepEqual(calls.queries.find(query => query.step === 'remove').params, [11, 41]);
  assert.deepEqual(calls.queries.find(query => query.step === 'insert').params, [41, 18, MANAGER]);
  assert.equal(state.task.status, 'in_progress');
  assert.equal(state.task.createdBy, CO);
  assert.equal(state.task.startDate, '2026-12-01');
});

test('existing overdue dates are editable, but a different past date and forged stored-date fields are rejected', async () => {
  const overdue = { ...task, startDate: '2026-10-01', dueDate: '2026-11-01' };
  const keep = fixture({ storedTask: overdue });
  await keep.service.updateTask('token', 41, { ...form, dueDate: '2026-11-01' });
  assert.equal(keep.state.task.dueDate, '2026-11-01');
  for (const dueDate of ['2026-11-02', '2026-10-01']) {
    const { service, calls } = fixture({ storedTask: overdue });
    await assert.rejects(service.updateTask('token', 41, { ...form, dueDate, existingDueDate: dueDate }), error => hasCode(ERROR_CODES.VALIDATION_ERROR)(error)
      && Object.hasOwn(error.fieldErrors, 'dueDate'));
    assert.equal(calls.events.includes('details'), false);
  }
});

test('a future due date cannot precede the stored start date', async () => {
  const { service, calls } = fixture({ storedTask: { ...task, startDate: '2026-12-24' } });
  await assert.rejects(service.updateTask('token', 41, { ...form, dueDate: '2026-12-23' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(calls.events.includes('details'), false);
});

test('invalid, inactive, resigned and unonboarded targets cannot receive reassignment', async () => {
  for (const targetOverride of [null, { id: NEW, employeeId: null },
    { id: NEW, employeeId: 18, name: 'Rafi', role: 'Employee', active: false, employmentStatus: 'active' },
    { id: NEW, employeeId: 18, name: 'Rafi', role: 'Employee', active: true, employmentStatus: 'resigned' }]) {
    const { service, state, calls } = fixture({ targetOverride });
    await assert.rejects(service.updateTask('token', 41, form), hasCode(ERROR_CODES.VALIDATION_ERROR));
    assert.equal(state.task.title, task.title);
    assert.deepEqual(state.assignments, [oldAssignment]);
    assert.equal(calls.events.includes('details'), false);
  }
});

test('employees, HR, disabled users and missing identities cannot edit tasks', async () => {
  for (const [user, code] of [[{ ...actor, role: 'employee' }, ERROR_CODES.FORBIDDEN],
    [{ ...actor, role: 'hr' }, ERROR_CODES.FORBIDDEN], [{ ...actor, active: false }, ERROR_CODES.FORBIDDEN],
    [null, ERROR_CODES.UNAUTHENTICATED]]) {
    const { service, calls } = fixture({ user });
    await assert.rejects(service.updateTask('token', 41, { ...form, role: 'admin' }), hasCode(code));
    assert.equal(calls.events.includes('connect'), false);
  }
});

test('admins can edit; role downgrade and deactivation are rechecked before locking the task', async () => {
  const admin = fixture({ user: { ...actor, role: 'admin' }, currentProfile: { ...profile, role: 'Admin' } });
  await admin.service.updateTask('token', 41, form);
  for (const currentProfile of [null, { ...profile, role: 'Employee' }, { ...profile, active: false }]) {
    const { service, calls } = fixture({ currentProfile });
    await assert.rejects(service.updateTask('token', 41, form), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.events.includes('lockTask'), false);
  }
});

test('invalid IDs/form data fail before a connection; a missing task is not found', async () => {
  const invalid = fixture();
  await assert.rejects(invalid.service.updateTask('token', '01', form), hasCode(ERROR_CODES.VALIDATION_ERROR));
  await assert.rejects(invalid.service.updateTask('token', 41, { ...form, title: '' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(invalid.calls.events.includes('connect'), false);
  const missing = fixture({ storedTask: null });
  await assert.rejects(missing.service.updateTask('token', 41, form), hasCode(ERROR_CODES.NOT_FOUND));
});

test('failures during editing/reassignment roll back both details and original assignment history', async () => {
  for (const step of ['profile', 'lockTask', 'assignments', 'assignee', 'details', 'remove', 'insert', 'get', 'COMMIT']) {
    const { service, calls, state } = fixture({ failures: { [step]: new Error('private database diagnostic') } });
    await assert.rejects(service.updateTask('private-token', 41, form), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
      && !JSON.stringify(error).includes('private'));
    assert.deepEqual(state.task, task);
    assert.deepEqual(state.assignments, [oldAssignment]);
    assert.equal(calls.events.includes('ROLLBACK'), true);
    assert.equal(calls.releases.length, 1);
  }
});

test('missing writes or a reload that loses a co-assignee cannot report successful editing', async () => {
  for (const options of [{ missingWrite: 'details' }, { missingWrite: 'remove' }, { missingWrite: 'insert' },
    { missingRead: true }, { omitCoassignee: true, assignments: [oldAssignment, coAssignment] }]) {
    const { service, state } = fixture(options);
    await assert.rejects(service.updateTask('token', 41, { ...form, replaceAssigneeId: OLD }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(state.task.title, task.title);
    assert.deepEqual(state.assignments, options.assignments || [oldAssignment]);
  }
});

test('an employee waiting behind reassignment cannot update a task after losing the assignment', { timeout: 5000 }, async () => {
  const managerLocked = Promise.withResolvers();
  const allowManager = Promise.withResolvers();
  const employeeAttempted = Promise.withResolvers();
  const { service, state } = fixture({
    usersByToken: { manager: actor, employee: { ...actor, id: OLD, role: 'employee' } },
    profilesById: { [MANAGER]: profile, [OLD]: { ...profile, id: OLD, role: 'Employee' } },
    onLockAttempt(id) { if (id === OLD) employeeAttempted.resolve(); },
    async afterTaskLock(id) { if (id === MANAGER) { managerLocked.resolve(); await allowManager.promise; } },
  });
  const manager = service.updateTask('manager', 41, form);
  await managerLocked.promise;
  const employee = assert.rejects(service.updateTaskStatus('employee', 41, { status: 'completed' }), hasCode(ERROR_CODES.NOT_FOUND));
  await employeeAttempted.promise;
  allowManager.resolve();
  await manager;
  await employee;
  assert.equal(state.task.status, 'in_progress');
  assert.deepEqual(state.assignments.map(row => row.userId), [NEW]);
});

test('auth outages cannot be replaced by caller-supplied identities', async () => {
  const { service, calls } = fixture({ sessionError: new Error('private auth error') });
  await assert.rejects(service.updateTask('private-token', 41, { ...form, user: actor }), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
    && !JSON.stringify(error).includes('private'));
  assert.equal(calls.events.includes('connect'), false);
});
