const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createLeaveRepository } = require('../repositories/leave');
const { createLeaveService } = require('../leave/service');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const OWNER = 'df350f34-70d2-438c-85fa-212c53b6039a';
const REVIEWER = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const SECOND_REVIEWER = '934fd1db-37dc-4b1c-9543-4b87fecb1255';
const actor = { id: REVIEWER, name: 'Reviewer', email: 'reviewer@example.com', role: 'manager', active: true };
const profile = { id: REVIEWER, name: 'Reviewer', role: 'Manager', active: true };
const employee = { id: 17, userId: OWNER, name: 'Ayesha', employmentStatus: 'active' };
const types = [{ id: 1, name: 'Annual Leave', defaultDays: 14 },
  { id: 4, name: 'Unpaid Leave', defaultDays: 0 }, { id: 8, name: 'Zero Allowance Leave', defaultDays: 0 }];
const request = { id: 41, employeeId: 17, leaveTypeId: 1, startDate: '2026-12-18', endDate: '2026-12-20',
  reason: 'Family visit', status: 'pending', reviewedBy: null, reviewedAt: null, privateDiagnostic: 'private detail' };
const REVIEWED_AT = new Date('2026-12-13T04:00:00.000Z');
const hasCode = code => error => error instanceof AppError && error.code === code;
const existing = (startDate, endDate, extra = {}) => ({ ...request, id: 50, startDate, endDate, status: 'approved', ...extra });

/** Uses the production SQL/repository and simulates transactions, exact hundredths and the employee mutex. */
function fixture({ user = actor, currentProfile = profile, owner = employee, requests = [request], balances = [],
  leaveTypes = types, usersByToken, profilesById, failures = {}, sessionError, missingReview = false,
  corruptReview, missingBalance = false, allowanceResult, overlapResult, afterEmployeeLock,
  onEmployeeAttempt, beforeRequestLock, commitThenFail = false } = {}) {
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
  const usage = (rows, employeeId, typeId, start, end) => rows
    .filter(row => row.employeeId === employeeId && row.leaveTypeId === typeId && row.status === 'approved'
      && row.startDate <= end && row.endDate >= start)
    .reduce((sum, row) => sum + (Date.parse(`${row.endDate < end ? row.endDate : end}T00:00:00Z`)
      - Date.parse(`${row.startDate > start ? row.startDate : start}T00:00:00Z`)) / 86400000 + 1, 0);
  const hundredths = value => {
    const [whole, fraction = ''] = String(value).split('.');
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  };
  const repository = createLeaveRepository({ db: { async connect() {
    calls.events.push('connect');
    if (failures.connect) throw failures.connect;
    let pending, unlock;
    const releaseLock = () => { if (unlock) { unlock(); unlock = undefined; } };
    return {
      async query(sql, params) {
        const text = sql.replace(/\s+/g, ' ').trim();
        const step = text.startsWith('BEGIN') ? 'BEGIN' : text.startsWith('SET LOCAL') ? 'timeout'
          : text.includes('FROM public.app_users AS profile') ? 'profile'
            : text.startsWith('SELECT employee_id AS') ? 'findOwner'
              : text.startsWith('SELECT employee.id,') ? 'employee'
                : text.startsWith('SELECT id, employee_id AS') ? 'request'
                  : text.startsWith('SELECT id, leave_name') ? 'type'
                    : text.startsWith('SELECT EXISTS') ? 'overlap'
                      : text.startsWith('WITH allowance') ? 'allowance'
                        : text.startsWith('UPDATE public.leave_requests') ? 'review'
                          : text.startsWith('WITH approved_usage') ? 'balance' : text;
        calls.events.push(step);
        calls.queries.push({ step, sql: text, params });
        if (failures[step] || failures[`${step}:${params?.[2]}`]) throw failures[step] ?? failures[`${step}:${params?.[2]}`];
        if (step === 'profile') {
          const row = profilesById ? profilesById[params[0]] : currentProfile;
          return { rows: row ? [row] : [] };
        }
        if (step === 'findOwner') {
          const row = state.requests.find(row => row.id === params[0]);
          return { rows: row ? [{ employeeId: row.employeeId }] : [] };
        }
        if (step === 'employee') {
          onEmployeeAttempt?.();
          unlock = await acquire();
          pending = structuredClone(state);
          await afterEmployeeLock?.();
          return { rows: owner && owner.id === params[0] ? [owner] : [] };
        }
        if (step === 'request') {
          beforeRequestLock?.(pending);
          const row = pending.requests.find(row => row.id === params[0]);
          return { rows: row ? [structuredClone(row)] : [] };
        }
        if (step === 'type') {
          const row = leaveTypes.find(row => row.id === params[0]);
          return { rows: row ? [row] : [] };
        }
        if (step === 'overlap') {
          const overlaps = pending.requests.some(row => row.id !== params[3] && row.employeeId === params[0]
            && ['pending', 'approved'].includes(row.status) && row.startDate <= params[2] && row.endDate >= params[1]);
          return { rows: [{ overlaps: overlapResult === undefined ? overlaps : overlapResult }] };
        }
        if (step === 'allowance') {
          if (allowanceResult !== undefined) return { rows: allowanceResult === null ? [] : [allowanceResult] };
          const [employeeId, leaveTypeId, year, start, end, defaultDays, days] = params;
          const row = pending.balances.find(row => row.employeeId === employeeId && row.leaveTypeId === leaveTypeId && row.year === year);
          const totalDays = row?.totalDays ?? String(defaultDays);
          return { rows: [{ totalDays, allowed: hundredths(totalDays)
            >= (usage(pending.requests, employeeId, leaveTypeId, start, end) + days) * 100 }] };
        }
        if (step === 'review') {
          const row = pending.requests.find(row => row.id === params[0] && row.employeeId === params[1] && row.status === 'pending');
          if (missingReview || !row) return { rows: [], rowCount: 0 };
          Object.assign(row, { status: params[2], reviewedBy: params[3], reviewedAt: REVIEWED_AT });
          return { rows: [{ ...row, ...corruptReview }], rowCount: 1 };
        }
        if (step === 'balance') {
          if (missingBalance) return { rows: [], rowCount: 0 };
          const [employeeId, leaveTypeId, year, start, end, defaultDays] = params;
          let row = pending.balances.find(row => row.employeeId === employeeId && row.leaveTypeId === leaveTypeId && row.year === year);
          const used = usage(pending.requests, employeeId, leaveTypeId, start, end);
          if (!row) {
            row = { id: 100 + pending.balances.length, employeeId, leaveTypeId, year, totalDays: Number(defaultDays).toFixed(2) };
            pending.balances.push(row);
          }
          assert.ok(used * 100 <= hundredths(row.totalDays), 'database used_days <= total_days constraint');
          row.usedDays = used.toFixed(2);
          return { rows: [{ id: row.id ?? 1 }], rowCount: 1 };
        }
        if (step === 'COMMIT') {
          if (pending) Object.assign(state, pending);
          releaseLock();
          if (commitThenFail) throw new Error('private lost commit reply');
        }
        if (step === 'ROLLBACK') { pending = undefined; releaseLock(); }
        return { rows: [] };
      },
      release(error) { calls.events.push('release'); calls.releases.push(error); releaseLock(); },
    };
  }, async query() { assert.fail('reviews must use a single checked-out transaction client'); } } });
  const service = createLeaveService({ leaves: repository, sessions: { async verifySession(token) {
    calls.events.push('verifySession');
    calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user: usersByToken ? usersByToken[token] : user };
  } } });
  return { service, calls, state };
}

test('approval saves the verified reviewer and one public result after the request and balance commit', async () => {
  const { service, calls, state } = fixture();
  assert.deepEqual(await service.reviewLeave('private-token', '41', { status: 'Approved' }), {
    leave: { id: 41, employeeUserId: OWNER, employeeName: 'Ayesha', type: 'Annual Leave',
      startDate: '2026-12-18', endDate: '2026-12-20', reason: 'Family visit', status: 'approved',
      reviewedBy: REVIEWER, reviewedAt: REVIEWED_AT.toISOString(), days: 3, daysByYear: [{ year: 2026, days: 3 }] },
  });
  assert.deepEqual(calls.tokens, ['private-token']);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'findOwner',
    'employee', 'request', 'type', 'overlap', 'allowance', 'review', 'balance', 'COMMIT', 'release']);
  assert.equal(state.requests[0].status, 'approved');
  assert.deepEqual(state.balances, [{ id: 100, employeeId: 17, leaveTypeId: 1, year: 2026, totalDays: '14.00', usedDays: '3.00' }]);
});

test('only current managers, HR and admins can review; incoming identity and totals are ignored', async () => {
  for (const [role, databaseRole] of [['manager', 'Manager'], ['hr', 'HR'], ['admin', 'Admin']]) {
    const { service, calls, state } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    const result = await service.reviewLeave('token', 41, { status: 'approved', employeeId: 999,
      employeeUserId: REVIEWER, reviewedBy: OWNER, reviewedAt: 'yesterday', days: 0, totalDays: 999,
      reason: 'Forged reason', type: 'Unpaid Leave', startDate: '2027-01-01', role: 'admin' });
    assert.deepEqual(calls.queries.find(row => row.step === 'review').params, [41, 17, 'approved', REVIEWER]);
    assert.equal(state.requests[0].reason, request.reason);
    assert.equal(result.leave.days, 3);
    assert.equal(JSON.stringify(result).includes('private'), false);
    assert.equal(Object.hasOwn(result.leave, 'employeeId'), false);
  }
});

test('missing/disabled/employee identities are denied before opening a database connection', async () => {
  for (const user of [null, { ...actor, active: false }, { ...actor, role: 'employee' }, { ...actor, role: 'forged' }]) {
    const { service, calls } = fixture({ user });
    await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }),
      hasCode(user ? ERROR_CODES.FORBIDDEN : ERROR_CODES.UNAUTHENTICATED));
    assert.equal(calls.events.includes('connect'), false);
  }
});

test('current role changes and disabled profiles are rechecked inside the transaction', async () => {
  for (const currentProfile of [null, { ...profile, role: 'Employee' }, { ...profile, active: false }]) {
    const { service, calls } = fixture({ currentProfile });
    await assert.rejects(service.reviewLeave('token', 41, { status: 'rejected' }), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.events.includes('findOwner'), false);
    assert.ok(calls.events.includes('ROLLBACK'));
  }
});

test('no reviewer role can approve or reject its own request, regardless of supplied owner identity', async () => {
  for (const [role, databaseRole] of [['manager', 'Manager'], ['hr', 'HR'], ['admin', 'Admin']]) {
    for (const status of ['approved', 'rejected']) {
      const { service, calls } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole },
        owner: { ...employee, userId: REVIEWER.toUpperCase() } });
      await assert.rejects(service.reviewLeave('token', 41, { status, employeeUserId: OWNER }), hasCode(ERROR_CODES.FORBIDDEN));
      assert.equal(calls.events.includes('review'), false);
    }
  }
});

test('invalid IDs and review decisions fail before database access', async () => {
  for (const [id, status] of [['041', 'approved'], [0, 'approved'], [41, 'pending'], [41, 'cancelled'], [41, 'approve']]) {
    const { service, calls } = fixture();
    await assert.rejects(service.reviewLeave('token', id, { status }), hasCode(ERROR_CODES.VALIDATION_ERROR));
    assert.equal(calls.events.includes('connect'), false);
  }
});

test('missing requests or owner links return NOT_FOUND, including deletion while waiting for a lock', async () => {
  for (const options of [{ requests: [] }, { owner: null }, { beforeRequestLock(state) { state.requests = []; } }]) {
    const { service, calls } = fixture(options);
    await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.NOT_FOUND));
    assert.equal(calls.events.includes('review'), false);
  }
});

test('a request moved to another employee cannot be reviewed under the wrong employee mutex', async () => {
  const { service, calls } = fixture({ beforeRequestLock(state) { state.requests[0].employeeId = 99; } });
  await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.CONFLICT));
  assert.equal(calls.events.includes('review'), false);
});

test('approved, rejected, cancelled and malformed states cannot be reviewed again', async () => {
  for (const status of ['approved', 'rejected', 'cancelled', null, 'Pending']) {
    for (const decision of ['approved', 'rejected']) {
      const { service, calls } = fixture({ requests: [{ ...request, status }] });
      await assert.rejects(service.reviewLeave('token', 41, { status: decision }), hasCode(ERROR_CODES.CONFLICT));
      assert.equal(calls.events.includes('review'), false);
    }
  }
});

test('old pending dates can be approved and rejected; new-application past-date rules do not apply', async () => {
  for (const status of ['approved', 'rejected']) {
    const { service } = fixture({ requests: [{ ...request, startDate: '2025-12-30', endDate: '2026-01-02' }] });
    const { leave } = await service.reviewLeave('token', 41, { status });
    assert.equal(leave.status, status);
    assert.deepEqual(leave.daysByYear, [{ year: 2025, days: 2 }, { year: 2026, days: 2 }]);
  }
});

test('rejection does not check overlap/quota or touch balances and can review an inactive employee history', async () => {
  const balances = [{ employeeId: 17, leaveTypeId: 1, year: 2026, totalDays: '0.00', usedDays: '0.00' }];
  const { service, calls, state } = fixture({ balances, owner: { ...employee, employmentStatus: 'inactive' },
    requests: [request, existing(request.startDate, request.endDate)] });
  assert.equal((await service.reviewLeave('token', 41, { status: 'Rejected' })).leave.status, 'rejected');
  assert.deepEqual(state.balances, balances);
  for (const step of ['overlap', 'allowance', 'balance']) assert.equal(calls.events.includes(step), false);
});

test('approval excludes itself but rechecks inclusive overlap across types with pending and approved requests', async () => {
  for (const status of ['pending', 'approved']) {
    const { service, calls } = fixture({ requests: [request, existing('2026-12-20', '2026-12-22', { status, leaveTypeId: 4 })] });
    await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.CONFLICT));
    assert.equal(calls.events.includes('review'), false);
    assert.deepEqual(calls.queries.find(row => row.step === 'overlap').params, [17, '2026-12-18', '2026-12-20', 41]);
  }
});

test('rejected/cancelled requests and other employees do not block approval', async () => {
  for (const extra of [{ status: 'rejected' }, { status: 'cancelled' }, { employeeId: 99 }]) {
    const { service } = fixture({ requests: [request, existing(request.startDate, request.endDate, extra)] });
    assert.equal((await service.reviewLeave('token', 41, { status: 'approved' })).leave.status, 'approved');
  }
});

test('approval rebuilds stale cached usage from approved dates and preserves an employee allowance override', async () => {
  const { service, state } = fixture({ requests: [request, existing('2026-12-01', '2026-12-12')],
    balances: [{ id: 10, employeeId: 17, leaveTypeId: 1, year: 2026, totalDays: '20.50', usedDays: '0.00' }] });
  await service.reviewLeave('token', 41, { status: 'approved' });
  assert.equal(state.balances[0].totalDays, '20.50');
  assert.equal(state.balances[0].usedDays, '15.00');
});

test('latest approved usage can exhaust a pending request allowance even when cached usage is zero', async () => {
  const { service, state, calls } = fixture({ requests: [request, existing('2026-12-01', '2026-12-12')],
    balances: [{ employeeId: 17, leaveTypeId: 1, year: 2026, totalDays: '14.00', usedDays: '0.00' }] });
  await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), error => {
    assert.equal(error.code, ERROR_CODES.VALIDATION_ERROR);
    assert.match(error.fieldErrors.endDate, /2026/);
    return true;
  });
  assert.equal(state.requests[0].status, 'pending');
  assert.equal(calls.events.includes('balance'), false);
});

test('fractional allowances remain exact: one day fits 1.50 days, two days do not', async () => {
  for (const endDate of ['2026-12-18', '2026-12-19']) {
    const { service, state } = fixture({ requests: [{ ...request, endDate }],
      balances: [{ employeeId: 17, leaveTypeId: 1, year: 2026, totalDays: '1.50', usedDays: '0.00' }] });
    if (endDate === '2026-12-18') {
      await service.reviewLeave('token', 41, { status: 'approved' });
      assert.equal(state.balances[0].usedDays, '1.00');
    } else await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  }
});

test('cross-year approval clips each year, creates missing balances and updates each snapshot once', async () => {
  const { service, state, calls } = fixture({ requests: [{ ...request, startDate: '2026-12-30', endDate: '2027-01-02' },
    existing('2025-12-31', '2026-01-02')],
    balances: [{ id: 10, employeeId: 17, leaveTypeId: 1, year: 2027, totalDays: '5.00', usedDays: '0.00' }] });
  await service.reviewLeave('token', 41, { status: 'approved' });
  assert.equal(state.balances.find(row => row.year === 2026).usedDays, '4.00');
  assert.equal(state.balances.find(row => row.year === 2026).totalDays, '14.00');
  assert.equal(state.balances.find(row => row.year === 2027).usedDays, '2.00');
  assert.equal(state.balances.find(row => row.year === 2027).totalDays, '5.00');
  assert.deepEqual(calls.queries.filter(row => row.step === 'balance').map(row => row.params[2]), [2026, 2027]);
});

test('failure of a later year quota leaves every request and balance unchanged', async () => {
  const { service, state, calls } = fixture({ requests: [{ ...request, startDate: '2026-12-30', endDate: '2027-01-02' }],
    balances: [{ employeeId: 17, leaveTypeId: 1, year: 2027, totalDays: '1.00', usedDays: '0.00' }] });
  const before = structuredClone(state);
  await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.deepEqual(state, before);
  assert.equal(calls.events.includes('review'), false);
});

test('only the explicit Unpaid Leave type skips quota/balance writes, and it still checks overlap', async () => {
  const unpaid = fixture({ requests: [{ ...request, leaveTypeId: 4 }] });
  await unpaid.service.reviewLeave('token', 41, { status: 'approved' });
  assert.ok(unpaid.calls.events.includes('overlap'));
  assert.equal(unpaid.calls.events.includes('allowance'), false);
  assert.deepEqual(unpaid.state.balances, []);
  const zero = fixture({ requests: [{ ...request, leaveTypeId: 8 }] });
  await assert.rejects(zero.service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  const overlap = fixture({ requests: [{ ...request, leaveTypeId: 4 }, existing(request.startDate, request.endDate)] });
  await assert.rejects(overlap.service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.CONFLICT));
});

test('repeated approval or rejection cannot apply usage a second time', async () => {
  const { service, state, calls } = fixture();
  await service.reviewLeave('token', 41, { status: 'approved' });
  for (const status of ['approved', 'rejected']) {
    await assert.rejects(service.reviewLeave('token', 41, { status }), hasCode(ERROR_CODES.CONFLICT));
  }
  assert.equal(state.balances[0].usedDays, '3.00');
  assert.equal(calls.events.filter(step => step === 'review').length, 1);
  assert.equal(calls.events.filter(step => step === 'balance').length, 1);
});

test('simultaneous reviewers of one request produce one decision and one usage update', { timeout: 2000 }, async () => {
  const firstLocked = Promise.withResolvers();
  const secondAttempt = Promise.withResolvers();
  let attempts = 0;
  const { service, state, calls } = fixture({
    usersByToken: { first: actor, second: { ...actor, id: SECOND_REVIEWER, role: 'hr' } },
    profilesById: { [REVIEWER]: profile, [SECOND_REVIEWER]: { ...profile, id: SECOND_REVIEWER, role: 'HR' } },
    onEmployeeAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
    async afterEmployeeLock() { if (attempts === 1) { firstLocked.resolve(); await secondAttempt.promise; } },
  });
  const first = service.reviewLeave('first', 41, { status: 'approved' });
  await firstLocked.promise;
  const second = service.reviewLeave('second', 41, { status: 'rejected' });
  const results = await Promise.allSettled([first, second]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].reason.code, ERROR_CODES.CONFLICT);
  assert.equal(state.requests[0].reviewedBy, REVIEWER);
  assert.equal(state.balances[0].usedDays, '3.00');
  assert.equal(calls.events.filter(step => step === 'balance').length, 1);
});

test('competing non-overlapping pending approvals serialize and cannot overspend the same allowance', { timeout: 2000 }, async () => {
  const firstLocked = Promise.withResolvers();
  const secondAttempt = Promise.withResolvers();
  let attempts = 0;
  const { service, state } = fixture({ requests: [request, { ...request, id: 42, startDate: '2026-12-22', endDate: '2026-12-24' }],
    balances: [{ employeeId: 17, leaveTypeId: 1, year: 2026, totalDays: '5.00', usedDays: '0.00' }],
    onEmployeeAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
    async afterEmployeeLock() { if (attempts === 1) { firstLocked.resolve(); await secondAttempt.promise; } },
  });
  const first = service.reviewLeave('first', 41, { status: 'approved' });
  await firstLocked.promise;
  const second = service.reviewLeave('second', 42, { status: 'approved' });
  const results = await Promise.allSettled([first, second]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].reason.code, ERROR_CODES.VALIDATION_ERROR);
  assert.deepEqual(state.requests.map(row => row.status), ['approved', 'pending']);
  assert.equal(state.balances[0].usedDays, '3.00');
});

test('review SQL locks employee before request, guards pending status, binds audit data and rebuilds usage', async () => {
  const { service, calls } = fixture();
  await service.reviewLeave('token', 41, { status: 'approved' });
  const query = step => calls.queries.find(row => row.step === step);
  assert.equal(query('BEGIN').sql, 'BEGIN ISOLATION LEVEL READ COMMITTED');
  assert.ok(calls.events.indexOf('employee') < calls.events.indexOf('request'));
  assert.match(query('employee').sql, /FOR UPDATE OF employee FOR SHARE OF profile$/);
  assert.match(query('request').sql, /WHERE id = \$1 FOR UPDATE$/);
  assert.match(query('overlap').sql, /\(\$4::integer IS NULL OR id <> \$4\)/);
  assert.match(query('type').sql, /WHERE id = \$1 FOR SHARE$/);
  assert.match(query('review').sql, /WHERE id = \$1 AND employee_id = \$2 AND status = 'pending'/);
  assert.match(query('review').sql, /reviewed_by = \$4, reviewed_at = CURRENT_TIMESTAMP/);
  assert.equal(query('review').sql.includes(REVIEWER), false);
  assert.match(query('balance').sql, /status = 'approved'/);
  assert.match(query('balance').sql, /LEAST\(end_date, \$5::date\) - GREATEST\(start_date, \$4::date\) \+ 1/);
  assert.match(query('balance').sql, /ON CONFLICT \(employee_id, leave_type_id, year\) DO UPDATE SET used_days = EXCLUDED.used_days/);
  assert.deepEqual(query('balance').params, [17, 1, 2026, '2026-01-01', '2026-12-31', 14]);
});

test('missing updates/balances, malformed quota/results and corrupted stored dates fail closed and roll back', async () => {
  for (const options of [{ missingReview: true }, { missingBalance: true }, { allowanceResult: null },
    { allowanceResult: { totalDays: 'NaN', allowed: true } }, { overlapResult: 'false' },
    { corruptReview: { status: 'pending' } }, { corruptReview: { reviewedBy: OWNER } },
    { corruptReview: { reviewedAt: null } }, { corruptReview: { reason: 'Changed privately' } },
    { requests: [{ ...request, endDate: '2026-02-30' }] }, { leaveTypes: [] }]) {
    const { service, state, calls } = fixture(options);
    const before = structuredClone(state);
    await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.deepEqual(state, before);
    assert.ok(calls.events.includes('ROLLBACK'));
    assert.equal(calls.events.includes('COMMIT'), false);
  }
});

test('database failures at each transaction phase return safe errors and leave no partial review or balance', async () => {
  for (const step of ['connect', 'BEGIN', 'timeout', 'profile', 'findOwner', 'employee', 'request', 'type',
    'overlap', 'allowance', 'review', 'balance', 'COMMIT']) {
    const original = new Error(`private SQL detail at ${step}`);
    const { service, state, calls } = fixture({ failures: { [step]: original } });
    const before = structuredClone(state);
    await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), error => {
      assert.equal(error.code, ERROR_CODES.SERVICE_UNAVAILABLE);
      assert.equal(error.cause, original);
      assert.equal(JSON.stringify(error).includes('private'), false);
      return true;
    });
    assert.deepEqual(state, before);
    if (!['connect', 'BEGIN'].includes(step)) assert.ok(calls.events.includes('ROLLBACK'));
  }
});

test('failure writing a second year rolls back the first balance and the approved status together', async () => {
  const { service, state } = fixture({ requests: [{ ...request, startDate: '2026-12-30', endDate: '2027-01-02' }],
    failures: { 'balance:2027': new Error('private balance failure') } });
  const before = structuredClone(state);
  await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.deepEqual(state, before);
});

test('rollback failure destroys the bad connection while preserving the original safe error cause', async () => {
  const original = new Error('private approval failure');
  const rollback = new Error('private rollback failure');
  const { service, calls } = fixture({ failures: { balance: original, ROLLBACK: rollback } });
  await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), error => error.cause === original);
  assert.deepEqual(calls.releases, [rollback]);
});

test('a lost commit response is not retried automatically; retry cannot duplicate approved usage', async () => {
  const { service, state, calls } = fixture({ commitThenFail: true });
  await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.equal(state.requests[0].status, 'approved');
  assert.equal(state.balances[0].usedDays, '3.00');
  await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), hasCode(ERROR_CODES.CONFLICT));
  assert.equal(calls.events.filter(step => step === 'review').length, 1);
});

test('safe session errors are preserved without opening a connection', async () => {
  const sessionError = new AppError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in.');
  const { service, calls } = fixture({ sessionError });
  await assert.rejects(service.reviewLeave('token', 41, { status: 'approved' }), error => error === sessionError);
  assert.equal(calls.events.includes('connect'), false);
});
