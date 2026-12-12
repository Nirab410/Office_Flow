const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRoomRepository } = require('../repositories/rooms');
const { createRoomService } = require('../rooms/service');
const { validateBookingListInput } = require('../rooms/validation');
const { encodeBookingCursor, decodeBookingCursor } = require('../rooms/booking-cursor');
const { storedTimeMicroseconds, formatStoredTime } = require('../rooms/calendar');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const NOW = Date.parse('2026-12-13T04:00:00Z');
const actor = { id: ID, name: 'Ayesha', email: 'ayesha@example.com', role: 'employee', active: true };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const rooms = [{ id: 1, name: 'Summit Room', isAvailable: true }, { id: 2, name: 'Focus Room', isAvailable: true }];
const record = (id, extra = {}) => ({ id, roomId: 1, bookedById: ID, date: '2026-12-15', startTime: '10:00',
  endTime: '11:00', purpose: 'Planning meeting', status: 'scheduled', createdAt: new Date(NOW),
  privateDiagnostic: 'private SQL detail', participants: ['retained attendee'], ...extra });
const data = [record(9), record(8, { bookedById: OTHER, roomId: 2 }), record(7, { startTime: '09:00', endTime: '10:00' }),
  record(6, { date: '2026-12-12', status: 'completed' }), record(5, { status: 'cancelled' }),
  record(4, { date: '2026-12-13', startTime: '09:00', endTime: '10:00', bookedById: OTHER }),
  record(3, { date: '2026-12-13', startTime: '08:00', endTime: '09:59:59.999999' })];
const input = { roomId: 1, date: '2026-12-15', startTime: '10:00', endTime: '11:00', purpose: 'New reservation' };
const hasCode = code => error => error instanceof AppError && error.code === code;
const time = value => {
  const [h, m, seconds = '0'] = value.split(':');
  const [s, fraction = ''] = seconds.split('.');
  return (Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000000 + Number(fraction.padEnd(6, '0'));
};
const compare = (a, b) => a.date.localeCompare(b.date) || time(a.startTime) - time(b.startTime) || a.id - b.id;

/** Real repository/service with simulated SQL selection and room/booking mutexes shared by create/cancel. */
function fixture({ user = actor, currentProfile = profile, bookings = data, roomRows = rooms, failures = {},
  forcedRows, missingUpdate = false, missingRead = false, corruptRead, beforeBookingLock,
  afterRoomLock, onRoomAttempt, commitThenFail = false, sessionError, clock = () => NOW } = {}) {
  const state = { bookings: structuredClone(bookings), rooms: structuredClone(roomRows) };
  const calls = { events: [], queries: [], tokens: [], releases: [] };
  const tails = new Map();
  let nextId = 100;
  async function acquire(key) {
    const previous = tails.get(key) ?? Promise.resolve();
    let unlock;
    tails.set(key, new Promise(resolve => { unlock = resolve; }));
    await previous;
    return unlock;
  }
  const repository = createRoomRepository({ db: { async connect() {
    calls.events.push('connect');
    if (failures.connect) throw failures.connect;
    const updates = new Map(), inserts = [], unlocks = [];
    const view = () => [...state.bookings.map(row => updates.get(row.id) ?? row), ...inserts];
    const releaseLocks = () => { while (unlocks.length) unlocks.pop()(); };
    const publicRow = row => ({ ...structuredClone(row), roomName: state.rooms.find(room => room.id === row.roomId)?.name ?? null,
      bookedBy: row.bookedById === null ? null : row.bookedById === ID ? 'Ayesha' : 'Hasan', ...corruptRead });
    return {
      async query(sql, params) {
        const text = sql.replace(/\s+/g, ' ').trim();
        const step = text.startsWith('BEGIN') ? 'BEGIN' : text.startsWith('SET LOCAL') ? 'timeout'
          : text.includes('FROM public.app_users AS profile') ? 'profile'
            : text.startsWith('SELECT id, room_name') ? 'room'
              : text.startsWith('SELECT id, room_id AS "roomId" FROM') ? 'findRoom'
                : text.includes('FROM public.meetings WHERE id = $1 FOR UPDATE') ? 'lockBooking'
                  : text.startsWith('UPDATE public.meetings') ? 'cancel'
                    : text.startsWith('SELECT EXISTS') ? 'overlap'
                      : text.startsWith('INSERT INTO public.meetings') ? 'insert'
                        : text.includes('FROM public.meetings AS booking') ? (text.includes('WHERE booking.id = $1') ? 'get' : 'list') : text;
        calls.events.push(step);
        calls.queries.push({ step, sql: text, params });
        if (failures[step]) throw failures[step];
        if (step === 'profile') return { rows: currentProfile ? [currentProfile] : [] };
        if (step === 'room') {
          onRoomAttempt?.();
          unlocks.push(await acquire(`room:${params[0]}`));
          await afterRoomLock?.(state);
          const row = state.rooms.find(room => room.id === params[0]);
          return { rows: row ? [structuredClone(row)] : [] };
        }
        if (step === 'findRoom') {
          const row = view().find(row => row.id === params[0]);
          return { rows: row ? [{ id: row.id, roomId: row.roomId }] : [] };
        }
        if (step === 'lockBooking') {
          unlocks.push(await acquire(`booking:${params[0]}`));
          beforeBookingLock?.(state);
          const row = view().find(row => row.id === params[0]);
          return { rows: row ? [structuredClone(row)] : [] };
        }
        if (step === 'cancel') {
          const row = view().find(row => row.id === params[0] && row.roomId === params[1] && row.status === params[2]);
          if (missingUpdate || !row) return { rows: [], rowCount: 0 };
          updates.set(row.id, { ...structuredClone(row), status: 'cancelled' });
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
        if (step === 'get') {
          const row = view().find(row => row.id === params[0]);
          return { rows: forcedRows !== undefined ? forcedRows : missingRead || !row ? [] : [publicRow(row)] };
        }
        if (step === 'list') {
          if (forcedRows !== undefined) return { rows: forcedRows };
          const [at, period, status, roomId, date, startTime, id, limit] = params;
          const cutoff = Date.parse(at) * 1000 + 6 * 3600 * 1000000;
          const rows = view().filter(row => {
            const end = Date.parse(`${row.date}T00:00:00Z`) * 1000 + time(row.endTime);
            return (status === null ? row.status !== 'cancelled' : row.status === status)
              && (roomId === null || row.roomId === roomId)
              && (period === null || (period === 'upcoming' ? end >= cutoff : end < cutoff))
              && (id === null || compare(row, { id, date, startTime }) > 0);
          });
          return { rows: rows.sort(compare).slice(0, limit).map(publicRow) };
        }
        if (step === 'overlap') {
          const [roomId, date, start, end] = params;
          return { rows: [{ overlaps: view().some(row => row.roomId === roomId && row.date === date && row.status !== 'cancelled'
            && time(row.startTime) < time(end) && time(row.endTime) > time(start)) }] };
        }
        if (step === 'insert') {
          const row = record(nextId++, { roomId: params[0], bookedById: params[1], date: params[2],
            startTime: params[3], endTime: params[4], purpose: params[5] });
          inserts.push(row);
          return { rows: [row], rowCount: 1 };
        }
        if (step === 'COMMIT') {
          state.bookings = [...state.bookings.map(row => updates.get(row.id) ?? row), ...inserts];
          updates.clear(); inserts.length = 0; releaseLocks();
          if (commitThenFail) throw new Error('private lost commit reply');
        }
        if (step === 'ROLLBACK') { updates.clear(); inserts.length = 0; releaseLocks(); }
        return { rows: [] };
      },
      release(error) { calls.events.push('release'); calls.releases.push(error); releaseLocks(); },
    };
  }, async query() { assert.fail('booking operations require one checked-out transaction client'); } } });
  const service = createRoomService({ rooms: repository, now: clock, sessions: { async verifySession(token) {
    calls.events.push('verifySession'); calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user };
  } } });
  return { service, state, calls };
}

test('all supported roles read the shared upcoming schedule in chronological order with public fields', async () => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['hr', 'HR'], ['manager', 'Manager'], ['admin', 'Admin']]) {
    const { service, calls } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    const result = await service.listBookings('private-token');
    assert.deepEqual(result.bookings.map(row => row.id), [4, 7, 8, 9]);
    assert.equal(result.bookings[0].bookedById, OTHER);
    assert.deepEqual(result.pagination, { limit: 20, hasMore: false, nextCursor: null });
    assert.equal(JSON.stringify(result).includes('private'), false);
    assert.equal(JSON.stringify(result).includes('participants'), false);
    assert.deepEqual(calls.tokens, ['private-token']);
    assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'list', 'COMMIT', 'release']);
  }
});

test('past/upcoming split uses precise Dhaka end timestamps, including equality and a one-microsecond boundary', async () => {
  const { service } = fixture();
  assert.deepEqual((await service.listBookings('token', { period: 'Past' })).bookings.map(row => row.id), [6, 3]);
  assert.deepEqual((await service.listBookings('token', { period: 'All' })).bookings.map(row => row.id), [6, 3, 4, 7, 8, 9]);
  assert.equal((await service.getBooking('token', 3)).booking.endTime, '09:59:59.999999');
});

test('chronological pagination resumes after date/start/id without skipping equal-start reservations', async () => {
  const { service, calls } = fixture();
  const first = await service.listBookings('token', { limit: '2' });
  assert.deepEqual(first.bookings.map(row => row.id), [4, 7]);
  assert.deepEqual(decodeBookingCursor(first.pagination.nextCursor), { date: '2026-12-15', startTime: '09:00', id: 7 });
  const second = await service.listBookings('token', { limit: 1, cursor: first.pagination.nextCursor });
  assert.deepEqual(second.bookings.map(row => row.id), [8]);
  const third = await service.listBookings('token', { limit: 1, cursor: second.pagination.nextCursor });
  assert.deepEqual(third.bookings.map(row => row.id), [9]);
  assert.equal(third.pagination.hasMore, false);
  assert.equal(calls.queries.find(row => row.step === 'list').params[7], 3);
});

test('pagination retains fractional seconds and cancelled records require an explicit status filter', async () => {
  const { service } = fixture({ bookings: [record(1, { startTime: '10:00:00.000001' }),
    record(2, { startTime: '10:00:00.000002' }), record(3, { status: 'cancelled' })] });
  const first = await service.listBookings('token', { limit: 1 });
  assert.equal(decodeBookingCursor(first.pagination.nextCursor).startTime, '10:00:00.000001');
  assert.deepEqual((await service.listBookings('token', { limit: 1, cursor: first.pagination.nextCursor })).bookings.map(row => row.id), [2]);
  assert.deepEqual((await service.listBookings('token', { status: 'Cancelled', roomId: '1' })).bookings.map(row => row.id), [3]);
  assert.equal((await service.getBooking('token', 3)).booking.status, 'cancelled');
});

test('room and status filters combine before pagination while forged identity/scope fields are ignored', async () => {
  const { service, calls } = fixture();
  assert.deepEqual((await service.listBookings('token', { roomId: 2, status: 'Scheduled', period: 'All',
    limit: 1, userId: OTHER, role: 'admin', scope: 'forged' })).bookings.map(row => row.id), [8]);
  const query = calls.queries.find(row => row.step === 'list');
  assert.deepEqual(query.params.slice(0, 4), [new Date(NOW).toISOString(), null, 'scheduled', 2]);
  assert.match(query.sql, /booking.meeting_date \+ booking.end_time >= \(\$1::timestamptz AT TIME ZONE 'Asia\/Dhaka'\)/);
  assert.match(query.sql, /\(booking.meeting_date, booking.start_time, booking.id\) > \(\$5::date, \$6::time, \$7\)/);
  assert.match(query.sql, /ORDER BY booking.meeting_date, booking.start_time, booking.id LIMIT \$8::integer$/);
  assert.match(query.sql, /LEFT JOIN public.meeting_rooms/);
});

test('lookup preserves null history and full stored times after room/organizer deletion', async () => {
  const { service } = fixture({ bookings: [record(9, { roomId: null, bookedById: null, createdAt: null,
    status: null, startTime: '23:00:00.000001', endTime: '24:00:00' })] });
  const { booking } = await service.getBooking('token', '9');
  assert.equal(booking.roomId, null); assert.equal(booking.roomName, null);
  assert.equal(booking.bookedById, null); assert.equal(booking.bookedBy, null);
  assert.equal(booking.createdAt, null); assert.equal(booking.status, null);
  assert.equal(booking.startTime, '23:00:00.000001'); assert.equal(booking.endTime, '24:00');
});

test('missing bookings and empty lists return clear public results', async () => {
  const { service } = fixture({ bookings: [] });
  assert.deepEqual(await service.listBookings('token'), { bookings: [], pagination: { limit: 20, hasMore: false, nextCursor: null } });
  await assert.rejects(service.getBooking('token', 9), hasCode(ERROR_CODES.NOT_FOUND));
  await assert.rejects(service.cancelBooking('token', 9), hasCode(ERROR_CODES.NOT_FOUND));
});

test('an owner cancels with room-first locking, retains history/participants and frees the slot only after commit', async () => {
  const { service, state, calls } = fixture({ bookings: [record(9)] });
  const { booking } = await service.cancelBooking('private-token', '9');
  assert.equal(booking.status, 'cancelled');
  assert.equal(state.bookings.length, 1);
  assert.deepEqual(state.bookings[0].participants, ['retained attendee']);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'findRoom', 'room',
    'lockBooking', 'cancel', 'get', 'COMMIT', 'release']);
  const update = calls.queries.find(row => row.step === 'cancel');
  assert.deepEqual(update.params, [9, 1, 'scheduled']);
  assert.match(update.sql, /room_id IS NOT DISTINCT FROM \$2::integer AND status IS NOT DISTINCT FROM \$3::text/);
  assert.equal(calls.queries.some(row => /^DELETE/.test(row.sql)), false);
  assert.deepEqual((await service.listBookings('token')).bookings, []);
  await service.createBooking('token', input);
  assert.equal(state.bookings.length, 2);
});

test('employees and HR cancel only owned bookings; managers/admins cancel others or removed organizers', async () => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['hr', 'HR'], ['manager', 'Manager'], ['admin', 'Admin']]) {
    for (const bookedById of [ID, OTHER, null]) {
      const { service, calls } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole }, bookings: [record(9, { bookedById })] });
      if (bookedById === ID || ['manager', 'admin'].includes(role)) {
        assert.equal((await service.cancelBooking('token', 9)).booking.status, 'cancelled');
      } else {
        await assert.rejects(service.cancelBooking('token', 9), hasCode(ERROR_CODES.FORBIDDEN));
        assert.equal(calls.events.includes('cancel'), false);
      }
    }
  }
});

test('cancellation works in maintenance rooms and for completed/past or null-status records', async () => {
  for (const status of ['scheduled', 'completed', null]) {
    const { service } = fixture({ roomRows: [{ ...rooms[0], isAvailable: false }],
      bookings: [record(9, { date: '2025-01-01', status })] });
    assert.equal((await service.cancelBooking('token', 9)).booking.status, 'cancelled');
  }
});

test('roomless history locks the booking itself and can be cancelled without a nonexistent room mutex', async () => {
  const { service, calls } = fixture({ bookings: [record(9, { roomId: null, createdAt: null })] });
  assert.equal((await service.cancelBooking('token', 9)).booking.roomName, null);
  assert.equal(calls.events.includes('room'), false);
  assert.ok(calls.events.includes('lockBooking'));
});

test('repeated cancellation is idempotent after permission checks and performs one status update', async () => {
  const { service, calls } = fixture({ bookings: [record(9)] });
  await service.cancelBooking('first', 9); await service.cancelBooking('second', 9);
  assert.equal(calls.events.filter(step => step === 'cancel').length, 1);
  const denied = fixture({ bookings: [record(9, { bookedById: OTHER, status: 'cancelled' })] });
  await assert.rejects(denied.service.cancelBooking('token', 9), hasCode(ERROR_CODES.FORBIDDEN));
});

test('role changes are rechecked using the current database profile for cancellations', async () => {
  const downgraded = fixture({ user: { ...actor, role: 'manager' }, bookings: [record(9, { bookedById: OTHER })] });
  await assert.rejects(downgraded.service.cancelBooking('token', 9), hasCode(ERROR_CODES.FORBIDDEN));
  const promoted = fixture({ currentProfile: { ...profile, role: 'Admin' }, bookings: [record(9, { bookedById: OTHER })] });
  await promoted.service.cancelBooking('token', 9);
});

test('removed bookings and room reassignment during locking cannot be cancelled under the wrong parent mutex', async () => {
  const missing = fixture({ bookings: [record(9)], beforeBookingLock(state) { state.bookings = []; } });
  await assert.rejects(missing.service.cancelBooking('token', 9), hasCode(ERROR_CODES.NOT_FOUND));
  const moved = fixture({ bookings: [record(9)], beforeBookingLock(state) { state.bookings[0].roomId = 2; } });
  await assert.rejects(moved.service.cancelBooking('token', 9), hasCode(ERROR_CODES.CONFLICT));
  assert.equal(moved.calls.events.includes('cancel'), false);
});

test('concurrent cancellations serialize and perform one update while both callers receive success', { timeout: 2000 }, async () => {
  const firstLocked = Promise.withResolvers(), secondAttempt = Promise.withResolvers();
  let attempts = 0;
  const { service, state, calls } = fixture({ bookings: [record(9)],
    onRoomAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
    async afterRoomLock() { if (attempts === 1) { firstLocked.resolve(); await secondAttempt.promise; } },
  });
  const first = service.cancelBooking('first', 9); await firstLocked.promise;
  const second = service.cancelBooking('second', 9);
  const results = await Promise.all([first, second]);
  assert.ok(results.every(result => result.booking.status === 'cancelled'));
  assert.equal(calls.events.filter(step => step === 'cancel').length, 1);
  assert.equal(state.bookings.length, 1);
});

test('a concurrent new booking waits for cancellation commit; failed cancellation keeps its slot occupied', { timeout: 2000 }, async () => {
  for (const fail of [false, true]) {
    const firstLocked = Promise.withResolvers(), secondAttempt = Promise.withResolvers();
    let attempts = 0;
    const { service, state } = fixture({ bookings: [record(9)], failures: fail ? { cancel: new Error('private failure') } : {},
      onRoomAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
      async afterRoomLock() { if (attempts === 1) { firstLocked.resolve(); await secondAttempt.promise; } },
    });
    const first = service.cancelBooking('cancel', 9); await firstLocked.promise;
    const second = service.createBooking('create', input);
    const results = await Promise.allSettled([first, second]);
    if (fail) {
      assert.equal(results[0].reason.code, ERROR_CODES.SERVICE_UNAVAILABLE);
      assert.equal(results[1].reason.code, ERROR_CODES.CONFLICT);
      assert.equal(state.bookings.length, 1); assert.equal(state.bookings[0].status, 'scheduled');
    } else {
      assert.ok(results.every(result => result.status === 'fulfilled'));
      assert.deepEqual(state.bookings.map(row => row.status), ['cancelled', 'scheduled']);
    }
  }
});

test('malformed pages and incorrect order/cursor rows cannot become successful public responses', async () => {
  const exposed = row => ({ ...row, roomName: 'Summit Room', bookedBy: 'Ayesha' });
  for (const forcedRows of [null, {}, [exposed(record(9)), exposed(record(7))], [exposed(record(9)), exposed(record(9))],
    Array.from({ length: 22 }, (_, i) => record(i + 1)), [{ ...record(9), roomName: 'Room', bookedBy: 'Ayesha', endTime: '24:00:00.000001' }]]) {
    const { service } = fixture({ forcedRows });
    await assert.rejects(service.listBookings('token'), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  }
  const { service } = fixture({ forcedRows: [{ ...record(9), roomName: 'Room', bookedBy: 'Ayesha' }] });
  await assert.rejects(service.getBooking('token', 8), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  await assert.rejects(service.listBookings('token', { cursor: encodeBookingCursor(record(9)) }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
});

test('failed writes or inconsistent post-cancellation results roll back the retained booking', async () => {
  for (const options of [{ missingUpdate: true }, { missingRead: true }, { corruptRead: { status: 'scheduled' } },
    { corruptRead: { purpose: 'Changed purpose' } }, { corruptRead: { bookedById: OTHER } },
    { corruptRead: { roomId: 2 } }, { corruptRead: { createdAt: new Date(NOW + 1) } }]) {
    const { service, state, calls } = fixture({ bookings: [record(9)], ...options });
    await assert.rejects(service.cancelBooking('token', 9), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(state.bookings[0].status, 'scheduled');
    assert.ok(calls.events.includes('ROLLBACK'));
  }
});

test('all new methods deny bad identities, disabled/currently missing profiles and invalid inputs safely', async () => {
  for (const [method, input] of [['listBookings', {}], ['getBooking', 9], ['cancelBooking', 9]]) {
    for (const user of [null, { ...actor, active: false }, { ...actor, role: 'forged' }]) {
      const { service, calls } = fixture({ user });
      await assert.rejects(service[method]('token', input), hasCode(user ? ERROR_CODES.FORBIDDEN : ERROR_CODES.UNAUTHENTICATED));
      assert.equal(calls.events.includes('connect'), false);
    }
    for (const currentProfile of [null, { ...profile, active: false }]) {
      const { service } = fixture({ currentProfile });
      await assert.rejects(service[method]('token', input), hasCode(ERROR_CODES.FORBIDDEN));
    }
  }
  const { service, calls } = fixture();
  await assert.rejects(service.listBookings('token', { limit: 101 }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  await assert.rejects(service.getBooking('token', '09'), hasCode(ERROR_CODES.VALIDATION_ERROR));
  await assert.rejects(service.cancelBooking('token', '9\n'), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(calls.events.includes('connect'), false);
});

test('provider/database failures preserve safe codes and never expose private diagnostics', async () => {
  for (const [method, input, phases] of [['listBookings', {}, ['list']], ['getBooking', 9, ['get']],
    ['cancelBooking', 9, ['findRoom', 'room', 'lockBooking', 'cancel', 'get']]]) {
    const safe = new AppError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in.');
    const denied = fixture({ sessionError: safe });
    await assert.rejects(denied.service[method]('token', input), error => error === safe);
    for (const phase of ['connect', 'BEGIN', 'timeout', 'profile', ...phases, 'COMMIT']) {
      const original = new Error('private SQL and credential detail');
      const { service, state } = fixture({ bookings: [record(9)], failures: { [phase]: original } });
      await assert.rejects(service[method]('token', input), error => {
        assert.equal(error.code, ERROR_CODES.SERVICE_UNAVAILABLE); assert.equal(error.cause, original);
        assert.equal(JSON.stringify(error).includes('private'), false); return true;
      });
      assert.equal(state.bookings[0].status, 'scheduled');
    }
  }
});

test('rollback failures discard the connection and lost commit replies can be retried idempotently', async () => {
  const original = new Error('private cancellation failure'), rollback = new Error('private rollback failure');
  const broken = fixture({ bookings: [record(9)], failures: { cancel: original, ROLLBACK: rollback } });
  await assert.rejects(broken.service.cancelBooking('token', 9), error => error.cause === original);
  assert.deepEqual(broken.calls.releases, [rollback]);
  const uncertain = fixture({ bookings: [record(9)], commitThenFail: true });
  await assert.rejects(uncertain.service.cancelBooking('token', 9), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.equal(uncertain.state.bookings[0].status, 'cancelled');
  // Stop simulating a lost reply for the read-only retry's COMMIT by using the retained state in a new fixture.
  const retry = fixture({ bookings: uncertain.state.bookings });
  await retry.service.cancelBooking('token', 9);
  assert.equal(retry.calls.events.includes('cancel'), false);
});

test('list/cursor validation has bounded canonical inputs and does not trust caller identities', () => {
  assert.deepEqual(validateBookingListInput(), { period: 'upcoming', status: null, roomId: null, limit: 20, cursor: null });
  const cursor = encodeBookingCursor({ id: 9, date: '2026-12-15', startTime: '10:00:00.123456' });
  assert.equal(validateBookingListInput({ period: 'Past', status: 'Cancelled', roomId: '1', limit: '100', cursor }).cursor.startTime, '10:00:00.123456');
  for (const fields of [null, [], { period: 'future' }, { status: 'pending' }, { roomId: 'room-1' }, { roomId: null },
    { limit: '01' }, { limit: '1e2' }, { limit: '2\n' }, { limit: 0 }, { limit: 101 }, { cursor: null }, { cursor: '' },
    { cursor: `${cursor}=` }, { cursor: 'a'.repeat(181) }, { cursor: Buffer.from('{"id":9}').toString('base64url') }]) {
    assert.throws(() => validateBookingListInput(fields), hasCode(ERROR_CODES.VALIDATION_ERROR));
  }
  assert.deepEqual(validateBookingListInput({ userId: OTHER, role: 'admin', organizerId: OTHER }), validateBookingListInput());
});

test('stored time parsing retains microseconds/24:00 without accepting malformed or out-of-day values', () => {
  assert.equal(storedTimeMicroseconds('10:00:00.000001'), 36000000001);
  assert.equal(storedTimeMicroseconds('24:00:00'), 86400000000);
  assert.equal(formatStoredTime('10:00:00.100000'), '10:00:00.1');
  assert.equal(formatStoredTime('10:00:00.000000'), '10:00');
  for (const value of ['24:00:00.000001', '24:01', '25:00', '10:00:60', '10:00:00.0000001', '10:00\n', '10:00Z', null]) {
    assert.equal(storedTimeMicroseconds(value), null);
  }
});
