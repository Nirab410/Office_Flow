const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createLeaveRepository } = require('../repositories/leave');
const { createLeaveService } = require('../leave/service');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER_ID = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const NOW = Date.parse('2026-12-12T12:00:00Z');
const actor = { id: ID, name: 'Ayesha', role: 'employee', active: true, email: 'ayesha@example.com' };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const employee = { id: 17, userId: ID, employmentStatus: 'active' };
const types = [{ id: 1, name: 'Annual Leave', defaultDays: 14 }, { id: 4, name: 'Unpaid Leave', defaultDays: 0 },
  { id: 8, name: 'Zero Allowance Leave', defaultDays: 0 }];
const input = { type: 'Annual Leave', startDate: '2026-12-18', endDate: '2026-12-20', reason: 'Family visit' };
const hasCode = code => error => error instanceof AppError && error.code === code;
const approved = (startDate, endDate, extra = {}) => ({ id: 50, employeeId: 17, leaveTypeId: 1,
  startDate, endDate, status: 'approved', reason: 'Existing request', ...extra });

/** Models database transactions and a per-employee mutex; live SQL planning is checked separately. */
function fixture({ user = actor, currentProfile = profile, currentEmployee = employee, leaveTypes = types,
  requests = [], balances = [], sessionError, failures = {}, overlapResult,
  allowanceResult, missingInsert = false, corruptInsert, commitThenFail = false,
  clock = () => NOW, afterEmployeeLock, onEmployeeAttempt } = {}) {
  const state = { requests: structuredClone(requests), balances: structuredClone(balances) };
  const calls = { events: [], queries: [], tokens: [], releases: [] };
  let tail = Promise.resolve();
  async function acquire() {
    const previous = tail;
    let unlock;
    tail = new Promise(resolve => { unlock = resolve; });
    await previous;
    return unlock;
  }
  const repository = createLeaveRepository({ db: { async connect() {
    calls.events.push('connect');
    if (failures.connect) throw failures.connect;
    let pending, unlock;
    const releaseLock = () => { if (unlock) { unlock(); unlock = undefined; } };
    return {
      async query(sql, params) {
        const text = sql.replace(/\s+/g, ' ').trim();
        const step = text.startsWith('BEGIN') ? 'BEGIN'
          : text.startsWith('SET LOCAL') ? 'timeout'
            : text.includes('FROM public.app_users AS profile') ? 'profile'
              : text.startsWith('SELECT id, user_id') ? 'employee'
                : text.startsWith('SELECT id, leave_name') ? 'type'
                  : text.startsWith('SELECT EXISTS') ? 'overlap'
                    : text.startsWith('WITH allowance') ? 'allowance'
                      : text.startsWith('INSERT INTO public.leave_requests') ? 'insert' : text;
        calls.events.push(step);
        calls.queries.push({ step, sql: text, params });
        if (failures[step]) throw failures[step];
        if (step === 'profile') return { rows: currentProfile ? [currentProfile] : [] };
        if (step === 'employee') {
          onEmployeeAttempt?.();
          unlock = await acquire();
          pending = structuredClone(state.requests);
          await afterEmployeeLock?.();
          return { rows: currentEmployee ? [currentEmployee] : [] };
        }
        if (step === 'type') { const row = leaveTypes.find(row => row.name === params[0]); return { rows: row ? [row] : [] }; }
        if (step === 'overlap') {
          const overlaps = pending.some(row => row.employeeId === params[0] && ['pending', 'approved'].includes(row.status)
            && row.startDate <= params[2] && row.endDate >= params[1]);
          return { rows: [{ overlaps: overlapResult === undefined ? overlaps : overlapResult }] };
        }
        if (step === 'allowance') {
          if (allowanceResult !== undefined) return { rows: allowanceResult === null ? [] : [allowanceResult] };
          const [employeeId, leaveTypeId, year, yearStart, yearEnd, defaultDays, days] = params;
          const balance = state.balances.find(row => row.employeeId === employeeId && row.leaveTypeId === leaveTypeId && row.year === year);
          const totalDays = balance?.totalDays ?? String(defaultDays);
          const used = pending.filter(row => row.employeeId === employeeId && row.leaveTypeId === leaveTypeId
            && row.status === 'approved' && row.startDate <= yearEnd && row.endDate >= yearStart)
            .reduce((sum, row) => {
              const start = row.startDate > yearStart ? row.startDate : yearStart;
              const end = row.endDate < yearEnd ? row.endDate : yearEnd;
              return sum + (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000 + 1;
            }, 0);
          // Fixture NUMERIC(5,2) comparison uses integer hundredths, independently of service math.
          const [whole, fraction = ''] = String(totalDays).split('.');
          const hundredths = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
          return { rows: [{ totalDays, allowed: hundredths >= (used + days) * 100 }] };
        }
        if (step === 'insert') {
          if (missingInsert) return { rows: [], rowCount: 0 };
          const row = { id: 100 + pending.length, employeeId: params[0], leaveTypeId: params[1],
            startDate: params[2], endDate: params[3], reason: params[4], status: 'pending',
            reviewedBy: null, reviewedAt: null, privateDiagnostic: 'private database data', ...corruptInsert };
          pending.push(row);
          return { rows: [row], rowCount: 1 };
        }
        if (step === 'COMMIT') {
          if (pending) state.requests = pending;
          releaseLock();
          if (commitThenFail) throw new Error('private lost commit response');
        }
        if (step === 'ROLLBACK') { pending = undefined; releaseLock(); }
        return { rows: [] };
      },
      release(error) { calls.events.push('release'); calls.releases.push(error); releaseLock(); },
    };
  }, async query() { assert.fail('leave operations must use their checked-out transaction client'); } } });
  const service = createLeaveService({ leaves: repository, now: clock, sessions: { async verifySession(token) {
    calls.events.push('verifySession');
    calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user };
  } } });
  return { service, calls, state };
}

test('submission verifies the exact token, resolves the employee/type and saves a pending request atomically', async () => {
  const { service, calls, state } = fixture();
  const result = await service.submitLeave('private-token', input);
  assert.deepEqual(result, { leave: { id: 100, employeeUserId: ID, employeeName: 'Ayesha', type: 'Annual Leave',
    startDate: '2026-12-18', endDate: '2026-12-20', reason: 'Family visit', status: 'pending',
    reviewedBy: null, reviewedAt: null, days: 3, daysByYear: [{ year: 2026, days: 3 }] } });
  assert.deepEqual(calls.tokens, ['private-token']);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'employee', 'type', 'overlap', 'allowance', 'insert', 'COMMIT', 'release']);
  assert.equal(state.requests.length, 1);
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.equal(Object.hasOwn(result.leave, 'employeeId'), false);
});

test('all supported active roles can apply only as their verified employee identity', async () => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['manager', 'Manager'], ['hr', 'HR'], ['admin', 'Admin']]) {
    const { service, calls } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    await service.submitLeave('token', { ...input, employeeId: 999, employeeUserId: OTHER_ID,
      status: 'approved', reviewedBy: OTHER_ID, reviewedAt: 'now', days: 0, totalDays: 999, role: 'admin' });
    assert.deepEqual(calls.queries.find(query => query.step === 'employee').params, [ID]);
    assert.deepEqual(calls.queries.find(query => query.step === 'insert').params, [17, 1, '2026-12-18', '2026-12-20', 'Family visit']);
  }
});

test('employee serialization, read-committed isolation and type/allowance locks are present in the actual SQL', async () => {
  const { service, calls } = fixture();
  await service.submitLeave('token', input);
  assert.equal(calls.queries.find(query => query.step === 'BEGIN').sql, 'BEGIN ISOLATION LEVEL READ COMMITTED');
  assert.match(calls.queries.find(query => query.step === 'employee').sql, /WHERE user_id = \$1 FOR UPDATE$/);
  assert.match(calls.queries.find(query => query.step === 'type').sql, /WHERE leave_name = \$1 FOR SHARE$/);
  const quota = calls.queries.find(query => query.step === 'allowance');
  assert.match(quota.sql, /WITH allowance AS MATERIALIZED/);
  assert.match(quota.sql, /year = \$3 FOR SHARE/);
  assert.match(quota.sql, /LEAST\(end_date, \$5::date\) - GREATEST\(start_date, \$4::date\) \+ 1/);
  assert.match(quota.sql, /status = 'approved'/);
  assert.match(quota.sql, /quota.total_days >= usage.used_days \+ \$7::integer/);
});

test('reason and type values remain bound SQL data, and initial status is a server-owned literal', async () => {
  const { service, calls } = fixture();
  const reason = "Private reason'); DELETE FROM leave_requests; --";
  await service.submitLeave('token', { ...input, reason });
  const query = calls.queries.find(query => query.step === 'insert');
  assert.equal(query.params[4], reason);
  assert.equal(query.sql.includes(reason), false);
  assert.match(query.sql, /\$5, 'pending'\)/);
  assert.deepEqual(calls.queries.find(query => query.step === 'type').params, ['Annual Leave']);
});

test('inclusive overlap with pending or approved leave blocks submission across leave types', async () => {
  for (const status of ['pending', 'approved']) {
    const { service, calls, state } = fixture({ requests: [approved('2026-12-20', '2026-12-22', { status, leaveTypeId: 2 })] });
    await assert.rejects(service.submitLeave('token', input), hasCode(ERROR_CODES.CONFLICT));
    assert.equal(calls.events.includes('insert'), false);
    assert.equal(state.requests.length, 1);
  }
});

test('rejected/cancelled requests and other employees do not block otherwise available dates', async () => {
  for (const existing of [approved(input.startDate, input.endDate, { status: 'rejected' }),
    approved(input.startDate, input.endDate, { status: 'cancelled' }),
    approved(input.startDate, input.endDate, { employeeId: 99 })]) {
    const { service } = fixture({ requests: [existing] });
    assert.equal((await service.submitLeave('token', input)).leave.status, 'pending');
  }
});

test('database default allowances and approved date usage override demo quotas or cached zero usage', async () => {
  const { service, calls } = fixture({ requests: [approved('2026-12-01', '2026-12-12', { days: 0 })],
    balances: [{ employeeId: 17, leaveTypeId: 1, year: 2026, totalDays: '14.00', usedDays: '0.00' }] });
  await assert.rejects(service.submitLeave('token', input), error => hasCode(ERROR_CODES.VALIDATION_ERROR)(error)
    && error.fieldErrors.endDate.includes('2026'));
  assert.equal(calls.events.includes('insert'), false);
});

test('a per-employee yearly allowance overrides the type default without being deducted on submission', async () => {
  const balances = [{ employeeId: 17, leaveTypeId: 1, year: 2026, totalDays: '20.00', usedDays: '12.00' }];
  const { service, state, calls } = fixture({ requests: [approved('2026-12-01', '2026-12-12')], balances });
  await service.submitLeave('token', input);
  assert.deepEqual(state.balances, balances);
  assert.equal(calls.queries.some(query => /^(INSERT INTO|UPDATE) public.leave_balances/.test(query.sql)), false);
});

test('year-crossing requests validate each year and cannot consume the following year’s exhausted quota', async () => {
  const { service, calls } = fixture({ requests: [approved('2027-01-05', '2027-01-18')] });
  await assert.rejects(service.submitLeave('token', { ...input, startDate: '2026-12-31', endDate: '2027-01-01' }), error => hasCode(ERROR_CODES.VALIDATION_ERROR)(error)
    && error.fieldErrors.endDate.includes('2027'));
  assert.deepEqual(calls.queries.filter(query => query.step === 'allowance').map(query => [query.params[2], query.params[6]]), [[2026, 1], [2027, 1]]);
});

test('approved cross-year usage is clipped to the year before comparing allowance', async () => {
  const { service } = fixture({ requests: [approved('2026-12-30', '2027-01-02', { days: 999 })],
    balances: [{ employeeId: 17, leaveTypeId: 1, year: 2027, totalDays: '3.00', usedDays: '0.00' }] });
  assert.equal((await service.submitLeave('token', { ...input, startDate: '2027-01-10', endDate: '2027-01-10' })).leave.days, 1);
});

test('decimal allowance is compared exactly in database numeric arithmetic', async () => {
  const options = { balances: [{ employeeId: 17, leaveTypeId: 1, year: 2026, totalDays: '1.50', usedDays: '0.00' }] };
  const allowed = fixture(options);
  assert.equal((await allowed.service.submitLeave('token', { ...input, endDate: input.startDate })).leave.days, 1);
  const denied = fixture(options);
  await assert.rejects(denied.service.submitLeave('token', { ...input, endDate: '2026-12-19' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
});

test('pending non-overlapping requests do not reserve quota before approval', async () => {
  const { service, state } = fixture({ requests: [approved('2026-12-20', '2027-01-02', { status: 'pending' })] });
  await service.submitLeave('token', { ...input, endDate: '2026-12-19' });
  assert.equal(state.requests.filter(row => row.status === 'pending').length, 2);
});

test('only explicit Unpaid Leave is quota-exempt; a paid type with zero days stays unavailable', async () => {
  const unpaid = fixture();
  assert.equal((await unpaid.service.submitLeave('token', { ...input, type: 'Unpaid Leave', endDate: '2027-01-03' })).leave.status, 'pending');
  assert.equal(unpaid.calls.events.includes('allowance'), false);
  const zero = fixture();
  await assert.rejects(zero.service.submitLeave('token', { ...input, type: 'Zero Allowance Leave' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
});

test('missing/inactive employee onboarding and a changed profile deny submission before insertion', async () => {
  for (const currentEmployee of [null, { ...employee, employmentStatus: 'inactive' }, { ...employee, employmentStatus: 'resigned' },
    { ...employee, userId: OTHER_ID }]) {
    const { service, calls } = fixture({ currentEmployee });
    await assert.rejects(service.submitLeave('token', input), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.events.includes('type'), false);
  }
  for (const currentProfile of [null, { ...profile, active: false }, { ...profile, role: 'Owner' }]) {
    const { service, calls } = fixture({ currentProfile });
    await assert.rejects(service.submitLeave('token', input), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.events.includes('employee'), false);
  }
});

test('invalid inputs, missing identity and disabled accounts fail before a database connection', async () => {
  for (const [user, code] of [[null, ERROR_CODES.UNAUTHENTICATED], [{ ...actor, active: false }, ERROR_CODES.FORBIDDEN],
    [{ ...actor, role: 'Owner' }, ERROR_CODES.FORBIDDEN]]) {
    const { service, calls } = fixture({ user });
    await assert.rejects(service.submitLeave('token', input), hasCode(code));
    assert.equal(calls.events.includes('connect'), false);
  }
  const invalid = fixture();
  await assert.rejects(invalid.service.submitLeave('token', { ...input, reason: '' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(invalid.calls.events.includes('connect'), false);
});

test('unavailable leave types produce a safe type-field error', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.submitLeave('token', { ...input, type: 'Unknown Leave' }), error => hasCode(ERROR_CODES.VALIDATION_ERROR)(error)
    && Object.hasOwn(error.fieldErrors, 'type'));
  assert.equal(calls.events.includes('insert'), false);
});

test('malformed overlap/allowance results fail closed instead of granting unlimited leave', async () => {
  for (const options of [{ overlapResult: null }, { overlapResult: 'false' }, { allowanceResult: null },
    { allowanceResult: { totalDays: 'NaN', allowed: true } }, { allowanceResult: { totalDays: 'Infinity', allowed: true } },
    { allowanceResult: { totalDays: '14', allowed: 'true' } }]) {
    const { service, calls } = fixture(options);
    await assert.rejects(service.submitLeave('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(calls.events.includes('insert'), false);
  }
});

test('dates are rechecked after lock waits that cross office midnight', async () => {
  let reads = 0;
  const { service, calls } = fixture({ clock: () => Date.parse(reads++ === 0 ? '2026-12-12T17:59:59Z' : '2026-12-12T18:00:00Z') });
  await assert.rejects(service.submitLeave('token', { ...input, startDate: '2026-12-12', endDate: '2026-12-12' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(calls.events.includes('overlap'), false);
});

test('two concurrent overlapping submissions serialize so only one request is saved', { timeout: 5000 }, async () => {
  const locked = Promise.withResolvers();
  const allowFirst = Promise.withResolvers();
  const secondAttempt = Promise.withResolvers();
  let locks = 0, attempts = 0;
  const { service, state } = fixture({
    onEmployeeAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
    async afterEmployeeLock() { if (++locks === 1) { locked.resolve(); await allowFirst.promise; } },
  });
  const first = service.submitLeave('first-token', input);
  await locked.promise;
  const second = assert.rejects(service.submitLeave('second-token', input), hasCode(ERROR_CODES.CONFLICT));
  await secondAttempt.promise;
  allowFirst.resolve();
  await first;
  await second;
  assert.equal(state.requests.length, 1);
});

test('database failures roll back requests, preserve allowances and keep private diagnostics out of errors', async () => {
  for (const step of ['timeout', 'profile', 'employee', 'type', 'overlap', 'allowance', 'insert', 'COMMIT']) {
    const failure = new Error('PRIVATE DATABASE CONNECTION');
    const { service, calls, state } = fixture({ failures: { [step]: failure } });
    await assert.rejects(service.submitLeave('PRIVATE TOKEN', { ...input, reason: 'PRIVATE REASON' }), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
      && error.cause === failure && !JSON.stringify(error).includes('PRIVATE'));
    assert.deepEqual(state.requests, []);
    assert.deepEqual(state.balances, []);
    assert.equal(calls.events.includes('ROLLBACK'), true);
    assert.equal(calls.releases.length, 1);
  }
});

test('missing or inconsistent inserted records cannot become successful pending applications', async () => {
  for (const options of [{ missingInsert: true }, { corruptInsert: { status: 'approved' } },
    { corruptInsert: { employeeId: 99 } }, { corruptInsert: { reviewedBy: OTHER_ID } }]) {
    const { service, state } = fixture(options);
    await assert.rejects(service.submitLeave('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(state.requests.length, 0);
  }
});

test('failed rollback discards the connection while preserving the original safe service error', async () => {
  const original = new Error('PRIVATE INSERT FAILURE');
  const cleanup = new Error('PRIVATE ROLLBACK FAILURE');
  const { service, calls } = fixture({ failures: { insert: original, ROLLBACK: cleanup } });
  await assert.rejects(service.submitLeave('token', input), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error) && error.cause === original);
  assert.deepEqual(calls.releases, [cleanup]);
});

test('session errors retain safe codes; provider outages never use a caller-supplied employee', async () => {
  for (const sessionError of [new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.'), new Error('PRIVATE AUTH ERROR')]) {
    const { service, calls } = fixture({ sessionError });
    await assert.rejects(service.submitLeave('PRIVATE TOKEN', { ...input, employeeId: 17, user: actor }), error => sessionError instanceof AppError
      ? error === sessionError : hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error) && !JSON.stringify(error).includes('PRIVATE'));
    assert.equal(calls.events.includes('connect'), false);
  }
});

test('an uncertain commit is not retried automatically, and a retry cannot duplicate the same date range', async () => {
  const { service, state, calls } = fixture({ commitThenFail: true });
  await assert.rejects(service.submitLeave('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.equal(state.requests.length, 1);
  await assert.rejects(service.submitLeave('token', input), hasCode(ERROR_CODES.CONFLICT));
  assert.equal(state.requests.length, 1);
  assert.equal(calls.queries.filter(query => query.step === 'insert').length, 1);
});
