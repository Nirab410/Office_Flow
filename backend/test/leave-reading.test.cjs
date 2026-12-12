const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createLeaveRepository } = require('../repositories/leave');
const { createLeaveService } = require('../leave/service');
const { validateLeaveListInput, validateLeaveBalanceInput } = require('../leave/validation');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const NOW = Date.parse('2026-12-13T04:00:00Z');
const actor = { id: ID, name: 'Ayesha', email: 'ayesha@example.com', role: 'employee', active: true };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const types = [{ id: 1, name: 'Annual Leave', defaultDays: 14 }, { id: 2, name: 'Sick Leave', defaultDays: 10 },
  { id: 3, name: 'Casual Leave', defaultDays: 7 }, { id: 4, name: 'Unpaid Leave', defaultDays: 0 },
  { id: 8, name: 'Zero Allowance Leave', defaultDays: 0 }];
const hasCode = code => error => error instanceof AppError && error.code === code;
const record = (id, employeeUserId = ID, extra = {}) => ({ id, employeeUserId,
  employeeName: employeeUserId === ID ? 'Ayesha' : 'Hasan', type: 'Annual Leave',
  startDate: '2026-12-18', endDate: '2026-12-20', reason: 'Family visit', status: 'pending',
  reviewedBy: null, reviewedAt: null, privateDiagnostic: 'private SQL detail', days: 999, ...extra });
const data = [record(9), record(8, OTHER, { status: 'approved' }), record(7, ID, { type: 'Sick Leave' }),
  record(6, ID, { status: 'rejected' }), record(5, OTHER, { status: 'cancelled' }), record(4)];

/** Simulates data selection and aggregation; query scope/parameters and live plans are checked separately. */
function fixture({ user = actor, currentProfile = profile, records = data, balances = [], leaveTypes = types,
  employees = [ID, OTHER], sessionError, failures = {}, forcedRows, forcedBalance,
  clock = () => NOW } = {}) {
  const calls = { events: [], queries: [], tokens: [], releases: [] };
  const repository = createLeaveRepository({ db: { async connect() {
    calls.events.push('connect');
    if (failures.connect) throw failures.connect;
    return {
      async query(sql, params) {
        const text = sql.replace(/\s+/g, ' ').trim();
        const step = text.startsWith('BEGIN') ? 'BEGIN' : text.startsWith('SET LOCAL') ? 'timeout'
          : text.includes('FROM public.app_users AS profile') ? 'profile'
            : text.startsWith('WITH target_employee') ? 'balances'
              : text.includes('FROM public.leave_requests AS request') ? (text.includes('WHERE request.id = $1') ? 'get' : 'list') : text;
        calls.events.push(step);
        calls.queries.push({ step, sql: text, params });
        if (failures[step]) throw failures[step];
        if (step === 'profile') return { rows: currentProfile ? [currentProfile] : [] };
        if (step === 'get' || step === 'list') {
          if (forcedRows !== undefined) return { rows: forcedRows };
          const owns = (row, id) => id === null || row.employeeUserId === id;
          if (step === 'get') return { rows: records.filter(row => row.id === params[0] && owns(row, params[1])) };
          const [scope, status, type, employeeUserId, beforeId, limit] = params;
          return { rows: records.filter(row => owns(row, scope) && owns(row, employeeUserId)
            && (status === null || row.status === status) && (type === null || row.type === type)
            && (beforeId === null || row.id < beforeId)).sort((a, b) => b.id - a.id).slice(0, limit) };
        }
        if (step === 'balances') {
          if (forcedBalance !== undefined) return { rows: forcedBalance === null ? [] : [forcedBalance] };
          const [userId, year, start, end] = params;
          if (!employees.includes(userId)) return { rows: [] };
          const rows = leaveTypes.map(type => {
            const stored = balances.find(row => row.employeeUserId === userId && row.type === type.name && row.year === year);
            const usedDays = records.filter(row => row.employeeUserId === userId && row.type === type.name
              && row.status === 'approved' && row.startDate <= end && row.endDate >= start)
              .reduce((sum, row) => sum + (Date.parse(`${row.endDate < end ? row.endDate : end}T00:00:00Z`)
                - Date.parse(`${row.startDate > start ? row.startDate : start}T00:00:00Z`)) / 86400000 + 1, 0);
            const [whole, fraction = ''] = String(stored?.totalDays ?? type.defaultDays).split('.');
            const totalHundredths = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
            const quotaExempt = type.name === 'Unpaid Leave';
            return { typeId: type.id, type: type.name, quotaExempt,
              totalDays: quotaExempt ? null : (totalHundredths / 100).toFixed(2), usedDays: String(usedDays),
              remainingDays: quotaExempt ? null : (Math.max(0, totalHundredths - usedDays * 100) / 100).toFixed(2),
              employeeId: 17, privateDiagnostic: 'private balance detail' };
          });
          return { rows: [{ employeeUserId: userId, balances: rows, privateDiagnostic: 'private detail' }] };
        }
        return { rows: [] };
      },
      release(error) { calls.events.push('release'); calls.releases.push(error); },
    };
  }, async query() { assert.fail('leave reads must use their checked-out transaction client'); } } });
  const service = createLeaveService({ leaves: repository, now: clock, sessions: { async verifySession(token) {
    calls.events.push('verifySession');
    calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user };
  } } });
  return { service, calls };
}

test('employees list only their own requests with safe fields and recomputed calendar days', async () => {
  const { service, calls } = fixture();
  const result = await service.listLeaves('private-token');
  assert.deepEqual(result.leaves.map(row => row.id), [9, 7, 6, 4]);
  assert.deepEqual(result.pagination, { limit: 20, hasMore: false, nextBeforeId: null });
  assert.equal(result.leaves[0].days, 3);
  assert.deepEqual(result.leaves[0].daysByYear, [{ year: 2026, days: 3 }]);
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.deepEqual(calls.tokens, ['private-token']);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'list', 'COMMIT', 'release']);
});

test('managers, HR and admins can list and inspect workspace requests', async () => {
  for (const [role, databaseRole] of [['manager', 'Manager'], ['hr', 'HR'], ['admin', 'Admin']]) {
    const { service, calls } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    assert.deepEqual((await service.listLeaves('token')).leaves.map(row => row.id), [9, 8, 7, 6, 5, 4]);
    assert.equal((await service.getLeave('token', '8')).leave.employeeUserId, OTHER);
    assert.equal(calls.queries.find(row => row.step === 'list').params[0], null);
  }
});

test('pagination applies visibility before the limit and uses the last visible ID as a cursor', async () => {
  const { service, calls } = fixture();
  const first = await service.listLeaves('token', { limit: '2' });
  assert.deepEqual(first.leaves.map(row => row.id), [9, 7]);
  assert.deepEqual(first.pagination, { limit: 2, hasMore: true, nextBeforeId: 7 });
  assert.deepEqual(calls.queries.find(row => row.step === 'list').params, [ID, null, null, null, null, 3]);
  const second = await service.listLeaves('token', { limit: 2, beforeId: first.pagination.nextBeforeId });
  assert.deepEqual(second.leaves.map(row => row.id), [6, 4]);
  assert.deepEqual(second.pagination, { limit: 2, hasMore: false, nextBeforeId: null });
});

test('empty own pages reveal no hidden requests or pagination metadata', async () => {
  const { service } = fixture({ records: [record(8, OTHER), record(7, OTHER)] });
  assert.deepEqual(await service.listLeaves('token', { limit: 1 }), {
    leaves: [], pagination: { limit: 1, hasMore: false, nextBeforeId: null },
  });
});

test('employee filters only narrow verified visibility and cannot supply a workspace scope', async () => {
  const { service, calls } = fixture();
  const result = await service.listLeaves('token', { employeeUserId: OTHER.toUpperCase(), role: 'admin',
    userId: OTHER, actor: { role: 'admin' }, scope: { employeeUserId: null } });
  assert.deepEqual(result.leaves, []);
  const query = calls.queries.find(row => row.step === 'list');
  assert.equal(query.params[0], ID);
  assert.equal(query.params[3], OTHER);
  assert.match(query.sql, /WHERE \(\$1::uuid IS NULL OR employee.user_id = \$1\)/);
  assert.match(query.sql, /AND \(\$4::uuid IS NULL OR employee.user_id = \$4\)/);
});

test('status, exact type and employee filters are combined in SQL before pagination', async () => {
  const { service, calls } = fixture({ currentProfile: { ...profile, role: 'Manager' } });
  const result = await service.listLeaves('token', { status: 'Approved', type: ' Annual Leave ', employeeUserId: OTHER, limit: 1 });
  assert.deepEqual(result.leaves.map(row => row.id), [8]);
  const query = calls.queries.find(row => row.step === 'list');
  assert.deepEqual(query.params, [null, 'approved', 'Annual Leave', OTHER, null, 2]);
  assert.match(query.sql, /ORDER BY request.id DESC LIMIT \$6::integer$/);
  assert.match(query.sql, /request.status = \$2/);
  assert.match(query.sql, /type.leave_name = \$3/);
});

test('hostile type labels remain bound data and cannot change the SQL scope', async () => {
  const { service, calls } = fixture();
  const type = "Annual Leave' OR true; --";
  assert.deepEqual((await service.listLeaves('token', { type })).leaves, []);
  const query = calls.queries.find(row => row.step === 'list');
  assert.equal(query.params[2], type);
  assert.equal(query.sql.includes(type), false);
});

test('individual reads use scoped route IDs and hide foreign and nonexistent requests identically', async () => {
  const { service, calls } = fixture();
  assert.equal((await service.getLeave('token', '9')).leave.id, 9);
  assert.deepEqual(calls.queries.find(row => row.step === 'get').params, [9, ID]);
  assert.match(calls.queries.find(row => row.step === 'get').sql, /WHERE request.id = \$1 AND \(\$2::uuid IS NULL OR employee.user_id = \$2\)/);
  for (const id of [8, 5, 999]) {
    await assert.rejects(service.getLeave('token', id), error => hasCode(ERROR_CODES.NOT_FOUND)(error)
      && error.message === 'Leave request not found.');
  }
});

test('role downgrades restrict both reads and promotions use the current database role', async () => {
  const downgraded = fixture({ user: { ...actor, role: 'manager' } });
  assert.deepEqual((await downgraded.service.listLeaves('token')).leaves.map(row => row.id), [9, 7, 6, 4]);
  await assert.rejects(downgraded.service.getLeave('token', 8), hasCode(ERROR_CODES.NOT_FOUND));
  const promoted = fixture({ currentProfile: { ...profile, role: 'HR' } });
  assert.equal((await promoted.service.getLeave('token', 8)).leave.id, 8);
});

test('balances use database defaults for every configured type, zero usage and explicit unpaid exemption', async () => {
  const { service, calls } = fixture({ records: [] });
  assert.deepEqual(await service.getMyLeaveBalances('private-token'), { employeeUserId: ID, year: 2026, balances: [
    { type: 'Annual Leave', quotaExempt: false, totalDays: 14, usedDays: 0, remainingDays: 14 },
    { type: 'Sick Leave', quotaExempt: false, totalDays: 10, usedDays: 0, remainingDays: 10 },
    { type: 'Casual Leave', quotaExempt: false, totalDays: 7, usedDays: 0, remainingDays: 7 },
    { type: 'Unpaid Leave', quotaExempt: true, totalDays: null, usedDays: 0, remainingDays: null },
    { type: 'Zero Allowance Leave', quotaExempt: false, totalDays: 0, usedDays: 0, remainingDays: 0 },
  ] });
  assert.deepEqual(calls.tokens, ['private-token']);
  assert.deepEqual(calls.queries.find(row => row.step === 'balances').params, [ID, 2026, '2026-01-01', '2026-12-31']);
  assert.equal(calls.events.filter(step => step === 'balances').length, 1);
});

test('balances clip approved dates to the requested year and ignore pending/rejected/cancelled and other owners', async () => {
  const records = [record(9, ID, { status: 'approved', startDate: '2025-12-30', endDate: '2026-01-02', days: 999 }),
    record(8, ID, { status: 'approved', startDate: '2026-12-31', endDate: '2027-01-02' }),
    record(7), record(6, ID, { status: 'rejected' }), record(5, ID, { status: 'cancelled' }),
    record(4, OTHER, { status: 'approved' }), record(3, ID, { type: 'Sick Leave', status: 'approved' })];
  const { service } = fixture({ records });
  const { balances } = await service.getMyLeaveBalances('token', { year: '2026' });
  assert.deepEqual(balances[0], { type: 'Annual Leave', quotaExempt: false, totalDays: 14, usedDays: 3, remainingDays: 11 });
  assert.equal(balances[1].usedDays, 3);
  assert.equal((await service.getMyLeaveBalances('token', { year: 2027 })).balances[0].usedDays, 2);
});

test('employee/year overrides preserve fractional totals and derive usage instead of trusting a stale cache', async () => {
  const { service } = fixture({ records: [record(9, ID, { status: 'approved', endDate: '2026-12-18' })],
    balances: [{ employeeUserId: ID, type: 'Annual Leave', year: 2026, totalDays: '1.50', usedDays: '0.00' },
      { employeeUserId: ID, type: 'Annual Leave', year: 2027, totalDays: '99.00' },
      { employeeUserId: OTHER, type: 'Annual Leave', year: 2026, totalDays: '99.00' }] });
  const result = await service.getMyLeaveBalances('token');
  assert.deepEqual(result.balances[0], { type: 'Annual Leave', quotaExempt: false, totalDays: 1.5, usedDays: 1, remainingDays: 0.5 });
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.equal(JSON.stringify(result).includes('employeeId'), false);
});

test('unpaid usage is shown while totals stay null; existing over-quota usage shows zero remaining', async () => {
  const { service } = fixture({ records: [record(9, ID, { type: 'Unpaid Leave', status: 'approved' }),
    record(8, ID, { status: 'approved' })],
    balances: [{ employeeUserId: ID, type: 'Annual Leave', year: 2026, totalDays: '1.00' }] });
  const { balances } = await service.getMyLeaveBalances('token');
  assert.deepEqual(balances[0], { type: 'Annual Leave', quotaExempt: false, totalDays: 1, usedDays: 3, remainingDays: 0 });
  assert.deepEqual(balances[3], { type: 'Unpaid Leave', quotaExempt: true, totalDays: null, usedDays: 3, remainingDays: null });
});

test('balance queries always use the verified owner even for reviewers or a forged owner/role/scope', async () => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['manager', 'Manager'], ['hr', 'HR'], ['admin', 'Admin']]) {
    const { service, calls } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    const result = await service.getMyLeaveBalances('token', { employeeUserId: OTHER, employeeId: 999, userId: OTHER,
      role: 'admin', scope: { employeeUserId: null }, totalDays: 999 });
    assert.equal(result.employeeUserId, ID);
    assert.equal(calls.queries.find(row => row.step === 'balances').params[0], ID);
  }
});

test('balances need a linked employee, while request history remains readable without active onboarding', async () => {
  const { service } = fixture({ employees: [] });
  await assert.rejects(service.getMyLeaveBalances('token'), hasCode(ERROR_CODES.FORBIDDEN));
  assert.equal((await service.listLeaves('token')).leaves.length, 4);
  const noTypes = fixture({ leaveTypes: [] });
  assert.deepEqual((await noTypes.service.getMyLeaveBalances('token')).balances, []);
});

test('default balance year follows Dhaka New Year and explicit years produce padded SQL dates', async () => {
  const { service, calls } = fixture({ clock: () => Date.parse('2026-12-31T18:00:00Z') });
  assert.equal((await service.getMyLeaveBalances('token')).year, 2027);
  await service.getMyLeaveBalances('token', { year: 1 });
  assert.deepEqual(calls.queries.filter(row => row.step === 'balances').at(-1).params, [ID, 1, '0001-01-01', '0001-12-31']);
});

test('balance SQL aggregates in one scoped query with approved-only clipped usage and employee/year overrides', async () => {
  const { service, calls } = fixture();
  await service.getMyLeaveBalances('token');
  const { sql, params } = calls.queries.find(row => row.step === 'balances');
  assert.match(sql, /SELECT id, user_id FROM public.employees WHERE user_id = \$1/);
  assert.match(sql, /JOIN target_employee AS employee ON employee.id = request.employee_id/);
  assert.match(sql, /request.status = 'approved'/);
  assert.match(sql, /LEAST\(request.end_date, \$4::date\) - GREATEST\(request.start_date, \$3::date\) \+ 1/);
  assert.match(sql, /COALESCE\(balance.total_days, type.default_days\)/);
  assert.match(sql, /balance.year = \$2/);
  assert.match(sql, /ORDER BY type.id\) FILTER \(WHERE type.id IS NOT NULL\)/);
  assert.equal(sql.includes('balance.used_days'), false);
  assert.equal(sql.includes(ID), false);
  assert.equal(calls.queries.some(row => /^(INSERT|UPDATE|DELETE)/.test(row.sql)), false);
  assert.deepEqual(params, [ID, 2026, '2026-01-01', '2026-12-31']);
});

test('all read services reject missing/disabled/unsupported identities and changed profiles', async () => {
  for (const [method, input] of [['listLeaves', {}], ['getLeave', 9], ['getMyLeaveBalances', {}]]) {
    for (const user of [null, { ...actor, active: false }, { ...actor, role: 'forged' }]) {
      const { service, calls } = fixture({ user });
      await assert.rejects(service[method]('token', input), hasCode(user ? ERROR_CODES.FORBIDDEN : ERROR_CODES.UNAUTHENTICATED));
      assert.equal(calls.events.includes('connect'), false);
    }
    for (const currentProfile of [null, { ...profile, active: false }, { ...profile, role: 'Unknown' }]) {
      const { service, calls } = fixture({ currentProfile });
      await assert.rejects(service[method]('token', input), hasCode(ERROR_CODES.FORBIDDEN));
      assert.ok(calls.events.includes('ROLLBACK'));
      assert.equal(calls.events.some(step => ['list', 'get', 'balances'].includes(step)), false);
    }
  }
});

test('invalid read inputs fail before a connection and aggregate safe field errors', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.listLeaves('token', { status: 'invalid', type: '\0', employeeUserId: 'employee-1',
    beforeId: '09', limit: '0' }), error => {
    assert.equal(error.code, ERROR_CODES.VALIDATION_ERROR);
    assert.deepEqual(Object.keys(error.fieldErrors).sort(), ['beforeId', 'employeeUserId', 'limit', 'status', 'type']);
    return true;
  });
  await assert.rejects(service.getLeave('token', '09'), hasCode(ERROR_CODES.VALIDATION_ERROR));
  await assert.rejects(service.getMyLeaveBalances('token', { year: '2026\n' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(calls.events.includes('connect'), false);
});

test('malformed pages, unordered/duplicate rows and corrupted public fields cannot become successful reads', async () => {
  for (const forcedRows of [null, {}, [record(4), record(9)], [record(9), record(9)],
    Array.from({ length: 22 }, (_, index) => record(100 - index)), [record(9, ID, { startDate: '2026-02-30' })],
    [record(9, ID, { status: null })], [record(9, ID, { reviewedBy: 'forged' })],
    [record(9, ID, { reviewedAt: new Date(NaN) })], [record(9, ID, { employeeName: null })]]) {
    const { service, calls } = fixture({ forcedRows });
    await assert.rejects(service.listLeaves('token'), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(calls.events.includes('COMMIT'), false);
  }
  const wrongId = fixture({ forcedRows: [record(4)] });
  await assert.rejects(wrongId.service.getLeave('token', 9), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  const badCursor = fixture({ forcedRows: [record(9)] });
  await assert.rejects(badCursor.service.listLeaves('token', { beforeId: 9 }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
});

test('defense checks also protect the extra pagination row and hide a mistakenly returned foreign lookup', async () => {
  const page = fixture({ forcedRows: [record(9), record(8, OTHER)] });
  await assert.rejects(page.service.listLeaves('token', { limit: 1 }), hasCode(ERROR_CODES.FORBIDDEN));
  const lookup = fixture({ forcedRows: [record(8, OTHER)] });
  await assert.rejects(lookup.service.getLeave('token', 8), hasCode(ERROR_CODES.NOT_FOUND));
});

test('malformed balance rows, identities, duplicates and non-finite or negative amounts fail closed', async () => {
  const balance = { typeId: 1, type: 'Annual Leave', quotaExempt: false, totalDays: '14.00', usedDays: '3', remainingDays: '11.00' };
  const wrapper = rows => ({ employeeUserId: ID, balances: rows });
  const malformed = [{ employeeUserId: OTHER, balances: [balance] }, wrapper(null), wrapper([null]), wrapper([balance, balance]),
    wrapper([{ ...balance, typeId: 0 }]), wrapper([{ ...balance, quotaExempt: true }]),
    ...['NaN', 'Infinity', '-1', '14\n', '1.234', '999999999999999999999', 14, null].map(totalDays => wrapper([{ ...balance, totalDays }])),
    wrapper([{ ...balance, type: 'Unpaid Leave', quotaExempt: true }])];
  for (const forcedBalance of malformed) {
    const { service, calls } = fixture({ forcedBalance });
    await assert.rejects(service.getMyLeaveBalances('token'), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(calls.events.includes('COMMIT'), false);
  }
});

test('session/database errors retain safe codes and keep private details out of every read response', async () => {
  for (const [method, input, step] of [['listLeaves', {}, 'list'], ['getLeave', 9, 'get'], ['getMyLeaveBalances', {}, 'balances']]) {
    const sessionError = new AppError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in.');
    const denied = fixture({ sessionError });
    await assert.rejects(denied.service[method]('private-token', input), error => error === sessionError);
    assert.equal(denied.calls.events.includes('connect'), false);
    for (const phase of ['connect', 'BEGIN', 'timeout', 'profile', step, 'COMMIT']) {
      const original = new Error('private SQL and credential diagnostic');
      const { service, calls } = fixture({ failures: { [phase]: original } });
      await assert.rejects(service[method]('private-token', input), error => {
        assert.equal(error.code, ERROR_CODES.SERVICE_UNAVAILABLE);
        assert.equal(error.cause, original);
        assert.equal(JSON.stringify(error).includes('private'), false);
        return true;
      });
      if (!['connect', 'BEGIN'].includes(phase)) assert.ok(calls.events.includes('ROLLBACK'));
    }
  }
});

test('list validation supplies bounded defaults, canonical filters and excludes claimed identity/scope', () => {
  assert.deepEqual(validateLeaveListInput(), { status: null, type: null, employeeUserId: null, beforeId: null, limit: 20 });
  assert.deepEqual(validateLeaveListInput({ status: 'Cancelled', type: ' Sick Leave ', employeeUserId: OTHER.toUpperCase(),
    beforeId: '2147483647', limit: '100', role: 'admin', userId: OTHER }), {
    status: 'cancelled', type: 'Sick Leave', employeeUserId: OTHER, beforeId: 2147483647, limit: 100,
  });
  assert.deepEqual(validateLeaveListInput({ status: 'All', type: 'All', employeeUserId: '' }), validateLeaveListInput());
});

test('list validation rejects non-objects, alternate limit/cursor formats and malformed text/UUID filters', () => {
  for (const value of [null, [], 'query', 1]) assert.throws(() => validateLeaveListInput(value), hasCode(ERROR_CODES.VALIDATION_ERROR));
  for (const limit of [0, 101, -1, 1.5, '01', '1e2', ' 2', '2\n', null, true, [], NaN, Infinity]) {
    assert.throws(() => validateLeaveListInput({ limit }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  }
  for (const fields of [{ beforeId: '1e2' }, { employeeUserId: `${ID}\n` }, { type: 'a'.repeat(81) },
    { type: ' ' }, { type: '\ud800' }, { type: 'Annual\nLeave' }, { status: null }]) {
    assert.throws(() => validateLeaveListInput(fields), hasCode(ERROR_CODES.VALIDATION_ERROR));
  }
});

test('balance year validation uses office dates, accepts boundaries and rejects noncanonical/unsafe inputs', () => {
  assert.deepEqual(validateLeaveBalanceInput({}, { now: Date.parse('2026-12-31T17:59:59Z') }), { year: 2026 });
  assert.deepEqual(validateLeaveBalanceInput({}, { now: Date.parse('2026-12-31T18:00:00Z') }), { year: 2027 });
  for (const year of [1, '1', 9999, '9999', 2026, '2026']) {
    assert.deepEqual(validateLeaveBalanceInput({ year, employeeUserId: OTHER }), { year: Number(year) });
  }
  for (const year of [0, 10000, 2026.5, null, true, [], {}, '0202', '2026\n', ' 2026', '2e3', NaN, Infinity]) {
    assert.throws(() => validateLeaveBalanceInput({ year }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  }
  for (const value of [null, [], 'query']) assert.throws(() => validateLeaveBalanceInput(value), hasCode(ERROR_CODES.VALIDATION_ERROR));
});
