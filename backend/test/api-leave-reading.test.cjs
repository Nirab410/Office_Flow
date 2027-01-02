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
const TOKEN = 'fake-leave-session';
const PRIVATE = 'PRIVATE_DATABASE_DIAGNOSTIC';
const actor = { id: ID, name: 'Ayesha', role: 'employee', active: true, email: 'ayesha@example.test' };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const record = (id, employeeUserId = ID, values = {}) => ({ id, employeeUserId, employeeName: employeeUserId === ID ? 'Ayesha' : 'Hasan',
  type: 'Annual Leave', startDate: '2026-12-30', endDate: '2027-01-02', reason: 'Family visit.', status: 'pending',
  reviewedBy: null, reviewedAt: null, employeeId: 17, internal: PRIVATE, days: 99, ...values });
const rawBalances = [
  { typeId: 1, type: 'Annual Leave', quotaExempt: false, totalDays: '14.5', usedDays: '3', remainingDays: '11.5', internal: PRIVATE },
  { typeId: 2, type: 'Unpaid Leave', quotaExempt: true, totalDays: null, usedDays: '2', remainingDays: null },
];

async function fixture(t, { user = actor, currentProfile = profile, records = [record(9), record(8, OTHER), record(7)],
  balances = rawBalances, employeeLinked = true, failure, suppliedService } = {}) {
  const calls = { tokens: [], scopes: [], balanceQueries: [], builds: 0, commits: 0, rollbacks: 0 };
  const repository = { async withTransaction(work) {
    try {
      const result = await work({
        async lockUserProfile() { return currentProfile; },
        async listVisibleLeaves({ scope, filters }) {
          if (failure === 'list') throw new Error(PRIVATE);
          calls.scopes.push(scope);
          return records.filter(row => (scope.employeeUserId === null || row.employeeUserId === scope.employeeUserId)
            && (!filters.employeeUserId || row.employeeUserId === filters.employeeUserId)
            && (!filters.status || row.status === filters.status) && (!filters.type || row.type === filters.type)
            && (!filters.beforeId || row.id < filters.beforeId)).sort((left, right) => right.id - left.id).slice(0, filters.limit + 1);
        },
        async findOwnBalances(query) {
          if (failure === 'balances') throw new Error(PRIVATE);
          calls.balanceQueries.push(query);
          return employeeLinked ? { employeeUserId: query.userId, balances } : null;
        },
      });
      if (failure === 'commit') throw new Error(PRIVATE);
      calls.commits++;
      return result;
    } catch (error) { calls.rollbacks++; throw error; }
  } };
  const leaves = createLeaveApiService({ now: () => Date.UTC(2027, 0, 2, 12), sessions: { async verifySession(token) {
    calls.tokens.push(token);
    if (token !== TOKEN) throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.');
    return { user };
  } }, buildRepository() { calls.builds++; return repository; } });
  const server = createApp({ apiRouter: createLeaveRouter({ leaves: { ...leaves, ...suppliedService } }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await stopped;
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = (path = '/api/leaves', headers = {}) => fetch(base + path, {
    headers: { Cookie: ACCESS_COOKIE + '=' + TOKEN, ...headers }, signal: AbortSignal.timeout(5000),
  });
  return { request, calls };
}

test('leave HTTP listing uses verified employee scope and strips private data/recomputes day counts', async t => {
  const { request, calls } = await fixture(t);
  const response = await request('/api/leaves?role=admin&scope=all');
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.leaves.map(row => row.id), [9, 7]);
  assert.equal(result.leaves[0].days, 4);
  assert.deepEqual(result.leaves[0].daysByYear, [{ year: 2026, days: 2 }, { year: 2027, days: 2 }]);
  assert.deepEqual(calls.scopes, [{ employeeUserId: ID }]);
  assert.equal(JSON.stringify(result).includes(PRIVATE), false);
  assert.equal(JSON.stringify(result).includes('employeeId'), false);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
});

test('Manager, HR and Admin can list workspace requests without changing whose balances are returned', async t => {
  for (const [role, storedRole] of [['manager', 'Manager'], ['hr', 'HR'], ['admin', 'Admin']]) {
    const { request, calls } = await fixture(t, { user: { ...actor, role }, currentProfile: { ...profile, role: storedRole } });
    assert.equal((await (await request()).json()).leaves.length, 3);
    const response = await request('/api/leaves/balances?year=2027&employeeUserId=' + OTHER + '&role=admin');
    assert.equal(response.status, 200);
    assert.equal((await response.json()).employeeUserId, ID);
    assert.deepEqual(calls.balanceQueries, [{ userId: ID, year: 2027 }]);
    assert.equal(calls.builds, 1);
  }
});

test('pagination and filters apply within employee scope; a foreign employee filter reveals no rows', async t => {
  const { request } = await fixture(t);
  const first = await (await request('/api/leaves?limit=1&status=Pending&type=Annual%20Leave')).json();
  assert.deepEqual(first.pagination, { limit: 1, hasMore: true, nextBeforeId: 9 });
  const next = await (await request('/api/leaves?limit=1&beforeId=9')).json();
  assert.deepEqual(next.leaves.map(row => row.id), [7]);
  assert.equal(next.pagination.hasMore, false);
  const hidden = await (await request('/api/leaves?employeeUserId=' + OTHER)).json();
  assert.deepEqual(hidden.leaves, []);
});

test('balances preserve fractions, null unpaid quotas, and the requested year without private type IDs', async t => {
  const { request, calls } = await fixture(t);
  const response = await request('/api/leaves/balances?year=2026');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { employeeUserId: ID, year: 2026, balances: [
    { type: 'Annual Leave', quotaExempt: false, totalDays: 14.5, usedDays: 3, remainingDays: 11.5 },
    { type: 'Unpaid Leave', quotaExempt: true, totalDays: null, usedDays: 2, remainingDays: null },
  ] });
  assert.deepEqual(calls.balanceQueries, [{ userId: ID, year: 2026 }]);
});

test('unlinked reviewers can still read requests while personal balances return 403', async t => {
  const { request } = await fixture(t, { user: { ...actor, role: 'hr' }, currentProfile: { ...profile, role: 'HR' }, employeeLinked: false });
  assert.equal((await request()).status, 200);
  const response = await request('/api/leaves/balances');
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, ERROR_CODES.FORBIDDEN);
});

test('empty request histories and configured-type lists are valid results', async t => {
  const { request } = await fixture(t, { records: [], balances: [] });
  assert.deepEqual((await (await request()).json()).leaves, []);
  assert.deepEqual((await (await request('/api/leaves/balances')).json()).balances, []);
});

test('anonymous/invalid requests cannot build the repository or load credentials', async t => {
  const { request, calls } = await fixture(t);
  for (const path of ['/api/leaves', '/api/leaves/balances']) assert.equal((await request(path, { Cookie: '' })).status, 401);
  for (const path of ['/api/leaves?limit=0', '/api/leaves?status=Unknown', '/api/leaves?beforeId=01', '/api/leaves/balances?year=02027']) {
    assert.equal((await request(path)).status, 400);
  }
  assert.equal(calls.builds, 0);
});

test('fresh database roles restrict a downgraded user and disabled profiles are denied', async t => {
  const downgraded = await fixture(t, { user: { ...actor, role: 'admin' } });
  assert.deepEqual((await (await downgraded.request()).json()).leaves.map(row => row.id), [9, 7]);
  const disabled = await fixture(t, { currentProfile: { ...profile, active: false } });
  assert.equal((await disabled.request()).status, 403);
  assert.equal((await disabled.request('/api/leaves/balances')).status, 403);
});

test('review timestamps are serialized from validated ISO strings', async t => {
  const { request } = await fixture(t, { records: [record(9, ID, { status: 'approved', reviewedBy: OTHER,
    reviewedAt: new Date('2027-01-02T10:00:00.000Z') })] });
  const response = await request();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).leaves[0].reviewedAt, '2027-01-02T10:00:00.000Z');
});

test('dependency and commit failures are safe 503 errors without partial public data', async t => {
  for (const [failure, path] of [['list', '/api/leaves'], ['balances', '/api/leaves/balances'], ['commit', '/api/leaves']]) {
    const { request, calls } = await fixture(t, { failure });
    const response = await request(path);
    assert.equal(response.status, 503);
    assert.equal((await response.text()).includes(PRIVATE), false);
    assert.equal(calls.commits, 0);
    assert.equal(calls.rollbacks, 1);
  }
});

test('malformed service pages/balances fail closed at the HTTP boundary', async t => {
  for (const suppliedService of [
    { async listLeaves() { return { leaves: [], pagination: { limit: 20, hasMore: true, nextBeforeId: 9 } }; } },
    { async listLeaves() { return { leaves: [record(9, ID, { reviewedAt: new Date() })], pagination: { limit: 20, hasMore: false, nextBeforeId: null } }; } },
  ]) {
    const { request } = await fixture(t, { suppliedService });
    // Raw Date/undefined timestamp or malformed pagination is not a public service result.
    assert.equal((await request()).status, 503);
  }
  const { request } = await fixture(t, { suppliedService: { async getMyLeaveBalances() {
    return { employeeUserId: ID, year: 2027, balances: [{ type: 'Annual Leave', quotaExempt: false, totalDays: -1, usedDays: 0, remainingDays: 0 }] };
  } } });
  assert.equal((await request('/api/leaves/balances')).status, 503);
});
