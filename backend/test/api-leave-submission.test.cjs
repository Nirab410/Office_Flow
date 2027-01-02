const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createApp } = require('../app');
const { createLeaveRouter } = require('../api/leave-router');
const { createLeaveApiService } = require('../api/leave-service');
const { ACCESS_COOKIE } = require('../api/session-cookies');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = '00000000-0000-4000-8000-000000000010';
const OTHER = '00000000-0000-4000-8000-000000000001';
const TOKEN = 'fake-leave-application-cookie';
const PRIVATE = 'PRIVATE_DATABASE_DIAGNOSTIC';
const actor = { id: ID, name: 'Ayesha', role: 'employee', active: true, email: 'ayesha@example.test' };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const employee = { id: 17, userId: ID, employmentStatus: 'active' };
const input = { type: ' Annual Leave ', startDate: '2027-12-30', endDate: '2028-01-02', reason: ' Family visit. ' };

async function fixture(t, { user = actor, currentProfile = profile, currentEmployee = employee,
  overlap = false, exhaustedYear, failure, submitLimit = 100, suppliedService } = {}) {
  const calls = { tokens: [], builds: 0, events: [], allowances: [], inserts: [] };
  const state = { requests: [], balances: [{ usedDays: 3 }] };
  const repository = { async withTransaction(work) {
    calls.events.push('begin');
    const draft = structuredClone(state.requests);
    try {
      const result = await work({
        async lockUserProfile() { return currentProfile; },
        async lockEmployee(userId) { assert.equal(userId, ID); return currentEmployee; },
        async lockLeaveType(name) {
          return name === 'Annual Leave' ? { id: 1, name, defaultDays: 14 }
            : name === 'Unpaid Leave' ? { id: 4, name, defaultDays: 0 } : null;
        },
        async hasOverlappingLeave(values) { assert.equal(values.employeeId, 17); return overlap; },
        async checkYearAllowance(values) {
          calls.allowances.push(values);
          return { totalDays: '14', allowed: values.year !== exhaustedYear };
        },
        async insertRequest(values) {
          if (failure === 'insert') throw new Error(PRIVATE);
          calls.inserts.push(values);
          const row = { id: 100 + draft.length, ...values, status: 'pending', reviewedBy: null, reviewedAt: null, internal: PRIVATE };
          draft.push(row);
          return row;
        },
      });
      if (failure === 'commit') throw new Error(PRIVATE);
      state.requests = draft;
      calls.events.push('commit');
      return result;
    } catch (error) { calls.events.push('rollback'); throw error; }
  } };
  const leaves = createLeaveApiService({ now: () => Date.UTC(2027, 0, 2, 12), sessions: { async verifySession(token) {
    calls.tokens.push(token);
    if (token !== TOKEN) throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.');
    return { user };
  } }, buildRepository() { calls.builds++; return repository; } });
  const server = createApp({ apiRouter: createLeaveRouter({ leaves: { ...leaves, ...suppliedService }, submitLimit }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await stopped;
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/leaves';
  const request = (body = input, headers = {}) => fetch(url, { method: 'POST',
    headers: { Cookie: ACCESS_COOKIE + '=' + TOKEN, 'Content-Type': 'application/json', Origin: 'http://localhost:5173', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  return { state, calls, request };
}

test('leave POST commits a pending application for the verified employee and returns 201 public data', async t => {
  const { request, state, calls } = await fixture(t);
  const response = await request({ ...input, employeeId: 99, employeeUserId: OTHER, role: 'Admin',
    status: 'approved', reviewedBy: OTHER, days: 0, remainingDays: 999 });
  assert.equal(response.status, 201);
  const { leave } = await response.json();
  assert.equal(leave.employeeUserId, ID);
  assert.equal(leave.reason, 'Family visit.');
  assert.equal(leave.type, 'Annual Leave');
  assert.equal(leave.status, 'pending');
  assert.equal(leave.reviewedBy, null);
  assert.equal(leave.days, 4);
  assert.deepEqual(leave.daysByYear, [{ year: 2027, days: 2 }, { year: 2028, days: 2 }]);
  assert.deepEqual(calls.tokens, [TOKEN]);
  assert.equal(state.requests[0].employeeId, 17);
  assert.deepEqual(state.balances, [{ usedDays: 3 }]);
  assert.deepEqual(calls.events, ['begin', 'commit']);
  assert.equal(JSON.stringify(leave).includes(PRIVATE), false);
  assert.equal(Object.hasOwn(leave, 'employeeId'), false);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
});

test('all supported roles may submit for their own linked employee; paid quota is checked per year', async t => {
  for (const [role, storedRole] of [['employee', 'Employee'], ['manager', 'Manager'], ['hr', 'HR'], ['admin', 'Admin']]) {
    const { request, calls } = await fixture(t, { user: { ...actor, role }, currentProfile: { ...profile, role: storedRole } });
    assert.equal((await request()).status, 201);
    assert.deepEqual(calls.allowances.map(value => [value.year, value.requestedDays]), [[2027, 2], [2028, 2]]);
  }
});

test('unpaid applications skip quotas without deducting or creating balance records', async t => {
  const { request, calls, state } = await fixture(t);
  assert.equal((await request({ ...input, type: 'Unpaid Leave' })).status, 201);
  assert.deepEqual(calls.allowances, []);
  assert.deepEqual(state.balances, [{ usedDays: 3 }]);
});

test('missing credentials and invalid forms fail before building a repository', async t => {
  const { request, calls } = await fixture(t);
  assert.equal((await request(input, { Cookie: '' })).status, 401);
  for (const body of [{}, null, { ...input, startDate: '2026-01-01' }, { ...input, endDate: '2027-12-29' }]) {
    assert.equal((await request(body)).status, 400);
  }
  assert.equal(calls.builds, 0);
});

test('inactive profiles and missing/inactive employee links reject applications without inserts', async t => {
  for (const options of [{ currentProfile: { ...profile, active: false } }, { currentEmployee: null },
    { currentEmployee: { ...employee, employmentStatus: 'inactive' } }]) {
    const { request, calls } = await fixture(t, options);
    assert.equal((await request()).status, 403);
    assert.deepEqual(calls.inserts, []);
    assert.ok(calls.events.includes('rollback'));
  }
});

test('overlap returns 409 and exhausted yearly quota returns a field-specific 400 without a write', async t => {
  const overlapping = await fixture(t, { overlap: true });
  assert.equal((await overlapping.request()).status, 409);
  assert.deepEqual(overlapping.calls.inserts, []);
  const quota = await fixture(t, { exhaustedYear: 2028 });
  const response = await quota.request();
  assert.equal(response.status, 400);
  assert.match((await response.json()).error.fieldErrors.endDate, /2028/);
  assert.deepEqual(quota.calls.inserts, []);
});

test('an unavailable database leave type returns a type field error', async t => {
  const { request, calls } = await fixture(t);
  const response = await request({ ...input, type: 'Unavailable Leave' });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.fieldErrors.type, 'Choose an available leave type.');
  assert.deepEqual(calls.inserts, []);
});

test('browser JSON/origin protections run before authentication and submission', async t => {
  const { request, calls } = await fixture(t);
  assert.equal((await request(input, { Origin: 'https://untrusted.example' })).status, 403);
  assert.equal((await request(input, { 'Content-Type': 'text/plain' })).status, 415);
  assert.deepEqual(calls.tokens, []);
});

test('submission has its own limiter and Retry-After header', async t => {
  const { request, calls } = await fixture(t, { submitLimit: 1 });
  assert.equal((await request()).status, 201);
  const response = await request();
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.equal(calls.tokens.length, 1);
});

test('insert/commit failures roll back and expose no private diagnostics', async t => {
  for (const failure of ['insert', 'commit']) {
    const { request, state, calls } = await fixture(t, { failure });
    const response = await request();
    assert.equal(response.status, 503);
    assert.equal((await response.text()).includes(PRIVATE), false);
    assert.deepEqual(state.requests, []);
    assert.ok(calls.events.includes('rollback'));
  }
});

test('incomplete submission service results become safe 503 responses', async t => {
  const { request } = await fixture(t, { suppliedService: { async submitLeave() { return { leave: null }; } } });
  assert.equal((await request()).status, 503);
});
