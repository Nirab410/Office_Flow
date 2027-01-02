const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createApp } = require('../app');
const { createLeaveRouter } = require('../api/leave-router');
const { createLeaveApiService } = require('../api/leave-service');
const { ACCESS_COOKIE } = require('../api/session-cookies');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const REVIEWER = '00000000-0000-4000-8000-000000000010';
const OWNER = '00000000-0000-4000-8000-000000000001';
const TOKEN = 'fake-leave-review-session';
const PRIVATE = 'PRIVATE_DATABASE_DIAGNOSTIC';
const actor = { id: REVIEWER, name: 'Reviewer', role: 'manager', active: true, email: 'reviewer@example.test' };
const profile = { id: REVIEWER, name: 'Reviewer', role: 'Manager', active: true };
const owner = { id: 17, userId: OWNER, name: 'Ayesha' };
const initial = { id: 41, employeeId: 17, leaveTypeId: 1, startDate: '2026-12-30', endDate: '2027-01-02',
  reason: 'Family visit.', status: 'pending', reviewedBy: null, reviewedAt: null };
const REVIEWED_AT = new Date('2027-01-02T10:00:00.000Z');

// Real service/HTTP wiring with a transactional store; repository tests cover SQL/NUMERIC/locks.
async function fixture(t, { user = actor, currentProfile = profile, employee = owner, request = initial,
  overlap = false, exhaustedYear, failure, reviewLimit = 100, suppliedService } = {}) {
  const state = { request: structuredClone(request), syncedYears: [] };
  const calls = { tokens: [], builds: 0, events: [], allowances: [], decisions: [], syncs: [] };
  const repository = { async withTransaction(work) {
    calls.events.push('begin');
    const draft = structuredClone(state);
    try {
      const result = await work({
        async lockUserProfile() { calls.events.push('profile'); return currentProfile; },
        async findRequestEmployeeId(id) { return state.request?.id === id ? state.request.employeeId : null; },
        async lockEmployeeById(id) { calls.events.push('employee'); return employee?.id === id ? employee : null; },
        async lockRequest(id) { calls.events.push('request'); return draft.request?.id === id ? structuredClone(draft.request) : null; },
        async lockLeaveTypeById(id) { return { id, name: id === 4 ? 'Unpaid Leave' : 'Annual Leave', defaultDays: id === 4 ? 0 : 14 }; },
        async hasOverlappingLeave(values) { assert.equal(values.excludeRequestId, 41); return overlap; },
        async checkYearAllowance(values) { calls.allowances.push(values); return { totalDays: '14', allowed: values.year !== exhaustedYear }; },
        async reviewRequest(values) {
          if (failure === 'decision') throw new Error(PRIVATE);
          calls.decisions.push(values);
          Object.assign(draft.request, { status: values.status, reviewedBy: values.reviewerId, reviewedAt: REVIEWED_AT });
          return { ...draft.request, internal: PRIVATE };
        },
        async synchronizeYearBalance(values) {
          calls.syncs.push(values);
          if (failure === 'balance') throw new Error(PRIVATE);
          draft.syncedYears.push(values.year);
        },
      });
      if (failure === 'commit') throw new Error(PRIVATE);
      Object.assign(state, draft);
      calls.events.push('commit');
      return result;
    } catch (error) { calls.events.push('rollback'); throw error; }
  } };
  const leaves = createLeaveApiService({ sessions: { async verifySession(token) {
    calls.tokens.push(token);
    if (token !== TOKEN) throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.');
    return { user };
  } }, buildRepository() { calls.builds++; return repository; } });
  const server = createApp({ apiRouter: createLeaveRouter({ leaves: { ...leaves, ...suppliedService }, reviewLimit }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await stopped;
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const send = (body = { status: 'approved' }, { id = '41', headers = {} } = {}) => fetch(base + '/api/leaves/' + id + '/review', {
    method: 'PATCH', headers: { Cookie: ACCESS_COOKIE + '=' + TOKEN, 'Content-Type': 'application/json', Origin: 'http://localhost:5173', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  return { send, calls, state };
}

test('review PATCH commits approval and per-year balance sync before returning a public decision', async t => {
  const { send, calls, state } = await fixture(t);
  const response = await send({ status: 'Approved', employeeUserId: REVIEWER, reviewerId: OWNER,
    role: 'Admin', startDate: '1900-01-01', reason: 'Forged edit', days: 0 });
  assert.equal(response.status, 200);
  const { leave } = await response.json();
  assert.equal(leave.employeeUserId, OWNER);
  assert.equal(leave.status, 'approved');
  assert.equal(leave.reviewedBy, REVIEWER);
  assert.equal(leave.reviewedAt, REVIEWED_AT.toISOString());
  assert.equal(leave.reason, initial.reason);
  assert.equal(leave.days, 4);
  assert.equal(JSON.stringify(leave).includes(PRIVATE), false);
  assert.equal(Object.hasOwn(leave, 'employeeId'), false);
  assert.deepEqual(calls.tokens, [TOKEN]);
  assert.deepEqual(calls.allowances.map(value => [value.year, value.requestedDays]), [[2026, 2], [2027, 2]]);
  assert.deepEqual(state.syncedYears, [2026, 2027]);
  assert.equal(state.request.status, 'approved');
  assert.ok(calls.events.indexOf('employee') < calls.events.indexOf('request'));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
});

test('Manager, HR and Admin may review without having their own employee record', async t => {
  for (const [role, databaseRole] of [['manager', 'Manager'], ['hr', 'HR'], ['admin', 'Admin']]) {
    const { send } = await fixture(t, { user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    assert.equal((await send()).status, 200);
  }
});

test('rejection succeeds without allowance/overlap blocking and does not synchronize balances', async t => {
  const { send, calls, state } = await fixture(t, { overlap: true, exhaustedYear: 2027 });
  assert.equal((await send({ status: 'rejected' })).status, 200);
  assert.equal(state.request.status, 'rejected');
  assert.deepEqual(calls.allowances, []);
  assert.deepEqual(calls.syncs, []);
  assert.deepEqual(state.syncedYears, []);
});

test('unpaid approval has no paid quota or balance writes', async t => {
  const { send, calls } = await fixture(t, { request: { ...initial, leaveTypeId: 4 } });
  const response = await send();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).leave.type, 'Unpaid Leave');
  assert.deepEqual(calls.allowances, []);
  assert.deepEqual(calls.syncs, []);
});

test('Employee and missing-session requests fail before building the repository', async t => {
  const anonymous = await fixture(t);
  assert.equal((await anonymous.send({ status: 'approved' }, { headers: { Cookie: '' } })).status, 401);
  assert.equal(anonymous.calls.builds, 0);
  const employee = await fixture(t, { user: { ...actor, role: 'employee' } });
  assert.equal((await employee.send({ status: 'approved', role: 'Admin' })).status, 403);
  assert.equal(employee.calls.builds, 0);
});

test('self-review, a role downgrade and a disabled profile cannot write decisions', async t => {
  for (const options of [{ employee: { ...owner, userId: REVIEWER } },
    { currentProfile: { ...profile, role: 'Employee' } }, { currentProfile: { ...profile, active: false } }]) {
    const { send, calls, state } = await fixture(t, options);
    assert.equal((await send()).status, 403);
    assert.deepEqual(calls.decisions, []);
    assert.equal(state.request.status, 'pending');
  }
});

test('missing requests return 404 and reviewed requests return 409 without a second quota update', async t => {
  const missing = await fixture(t, { request: null });
  assert.equal((await missing.send()).status, 404);
  const repeated = await fixture(t);
  assert.equal((await repeated.send()).status, 200);
  assert.equal((await repeated.send({ status: 'rejected' })).status, 409);
  assert.equal(repeated.calls.decisions.length, 1);
  assert.deepEqual(repeated.state.syncedYears, [2026, 2027]);
});

test('new overlaps and exhausted yearly allowance prevent approval before writing', async t => {
  const overlap = await fixture(t, { overlap: true });
  assert.equal((await overlap.send()).status, 409);
  assert.deepEqual(overlap.calls.decisions, []);
  const quota = await fixture(t, { exhaustedYear: 2027 });
  const response = await quota.send();
  assert.equal(response.status, 400);
  assert.match((await response.json()).error.fieldErrors.endDate, /2027/);
  assert.deepEqual(quota.calls.decisions, []);
});

test('invalid IDs and decisions are rejected before repository creation', async t => {
  const { send, calls } = await fixture(t);
  assert.equal((await send({ status: 'approved' }, { id: '01' })).status, 400);
  for (const body of [{}, null, { status: 'pending' }, { status: 'cancelled' }]) assert.equal((await send(body)).status, 400);
  assert.equal(calls.builds, 0);
});

test('review browser protections and its separate rate limiter run before the service', async t => {
  const guarded = await fixture(t);
  assert.equal((await guarded.send({}, { headers: { Origin: 'https://untrusted.example' } })).status, 403);
  assert.equal((await guarded.send({}, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.deepEqual(guarded.calls.tokens, []);
  const limited = await fixture(t, { reviewLimit: 1 });
  assert.equal((await limited.send({ status: 'rejected' })).status, 200);
  const response = await limited.send();
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.equal(limited.calls.tokens.length, 1);
});

test('decision, balance and commit failures roll back the entire review and hide diagnostics', async t => {
  for (const failure of ['decision', 'balance', 'commit']) {
    const { send, state, calls } = await fixture(t, { failure });
    const response = await send();
    assert.equal(response.status, 503);
    assert.equal((await response.text()).includes(PRIVATE), false);
    assert.equal(state.request.status, 'pending');
    assert.deepEqual(state.syncedYears, []);
    assert.ok(calls.events.includes('rollback'));
  }
});

test('a malformed review result is a safe 503 rather than a confirmed decision', async t => {
  const { send } = await fixture(t, { suppliedService: { async reviewLeave() { return {}; } } });
  assert.equal((await send()).status, 503);
});
