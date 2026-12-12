const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRoomRepository } = require('../repositories/rooms');
const { createRoomService } = require('../rooms/service');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const NOW = Date.parse('2026-12-13T04:35:59.999Z');
const actor = { id: ID, name: 'Ayesha', email: 'ayesha@example.com', role: 'employee', active: true };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const availableRooms = [{ id: 1, name: 'Summit Room', isAvailable: true }, { id: 2, name: 'Focus Room', isAvailable: true }];
const input = { roomId: 1, date: '2026-12-15', startTime: '10:00', endTime: '11:00', purpose: 'Planning meeting' };
const hasCode = code => error => error instanceof AppError && error.code === code;
const existing = (startTime, endTime, extra = {}) => ({ id: 41, bookedById: OTHER, ...input,
  startTime, endTime, status: 'scheduled', ...extra });

/** Simulates native TIME precision in microseconds, independently of minute-only form helpers. */
function microseconds(time) {
  const [hour, minute, second = '0'] = time.split(':');
  const [whole, fraction = ''] = second.split('.');
  return (Number(hour) * 3600 + Number(minute) * 60 + Number(whole)) * 1000000 + Number(fraction.padEnd(6, '0'));
}

/** Exercises the real repository/service with per-room mutexes and staged transaction inserts. */
function fixture({ user = actor, currentProfile = profile, roomRows = availableRooms, bookings = [], sessionError,
  failures = {}, overlapResult, missingInsert = false, corruptInsert, commitThenFail = false,
  clock = () => NOW, afterRoomLock, afterOverlap, onRoomAttempt, usersByToken, profilesById } = {}) {
  const state = { bookings: structuredClone(bookings), rooms: structuredClone(roomRows) };
  const calls = { events: [], queries: [], tokens: [], releases: [] };
  const tails = new Map();
  let nextId = 100;
  async function acquire(roomId) {
    const previous = tails.get(roomId) ?? Promise.resolve();
    let unlock;
    tails.set(roomId, new Promise(resolve => { unlock = resolve; }));
    await previous;
    return unlock;
  }
  const repository = createRoomRepository({ db: { async connect() {
    calls.events.push('connect');
    if (failures.connect) throw failures.connect;
    let pending = [], unlock;
    const releaseLock = () => { if (unlock) { unlock(); unlock = undefined; } };
    return {
      async query(sql, params) {
        const text = sql.replace(/\s+/g, ' ').trim();
        const step = text.startsWith('BEGIN') ? 'BEGIN' : text.startsWith('SET LOCAL') ? 'timeout'
          : text.includes('FROM public.app_users AS profile') ? 'profile'
            : text.includes('FROM public.meeting_rooms') ? 'room'
              : text.startsWith('SELECT EXISTS') ? 'overlap'
                : text.startsWith('INSERT INTO public.meetings') ? 'insert' : text;
        calls.events.push(step);
        calls.queries.push({ step, sql: text, params });
        if (failures[step]) throw failures[step];
        if (step === 'profile') {
          const row = profilesById ? profilesById[params[0]] : currentProfile;
          return { rows: row ? [row] : [] };
        }
        if (step === 'room') {
          onRoomAttempt?.(params[0]);
          unlock = await acquire(params[0]);
          await afterRoomLock?.({ roomId: params[0], state });
          const row = state.rooms.find(row => row.id === params[0]);
          return { rows: row ? [structuredClone(row)] : [] };
        }
        if (step === 'overlap') {
          const [roomId, date, start, end] = params;
          const overlaps = [...state.bookings, ...pending].some(row => row.roomId === roomId && row.date === date
            && row.status !== 'cancelled' && microseconds(row.startTime) < microseconds(end)
            && microseconds(row.endTime) > microseconds(start));
          await afterOverlap?.();
          return { rows: [{ overlaps: overlapResult === undefined ? overlaps : overlapResult }] };
        }
        if (step === 'insert') {
          if (missingInsert) return { rows: [], rowCount: 0 };
          const row = { id: nextId++, roomId: params[0], bookedById: params[1], date: params[2],
            startTime: params[3], endTime: params[4], purpose: params[5], status: 'scheduled',
            createdAt: new Date(NOW), privateDiagnostic: 'private database detail', ...corruptInsert };
          pending.push(row);
          return { rows: [row], rowCount: 1 };
        }
        if (step === 'COMMIT') {
          state.bookings.push(...pending);
          pending = [];
          releaseLock();
          if (commitThenFail) throw new Error('private lost commit reply');
        }
        if (step === 'ROLLBACK') { pending = []; releaseLock(); }
        return { rows: [] };
      },
      release(error) { calls.events.push('release'); calls.releases.push(error); releaseLock(); },
    };
  }, async query() { assert.fail('booking creation must use its checked-out transaction client'); } } });
  const service = createRoomService({ rooms: repository, now: clock, sessions: { async verifySession(token) {
    calls.events.push('verifySession');
    calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user: usersByToken ? usersByToken[token] : user };
  } } });
  return { service, state, calls };
}

test('booking creation verifies the exact token, locks current identity/room and returns a public result after commit', async () => {
  const { service, state, calls } = fixture();
  assert.deepEqual(await service.createBooking('private-token', { ...input, roomId: '1' }), {
    booking: { id: 100, roomId: 1, roomName: 'Summit Room', bookedById: ID, bookedBy: 'Ayesha',
      date: '2026-12-15', startTime: '10:00', endTime: '11:00', purpose: 'Planning meeting',
      status: 'scheduled', createdAt: new Date(NOW).toISOString() },
  });
  assert.deepEqual(calls.tokens, ['private-token']);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'room', 'overlap', 'insert', 'COMMIT', 'release']);
  assert.equal(state.bookings.length, 1);
});

test('all active roles create as the verified organizer without requiring employee onboarding or accepting forged facts', async () => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['hr', 'HR'], ['manager', 'Manager'], ['admin', 'Admin']]) {
    const { service, calls } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    const result = await service.createBooking('token', { ...input, bookedById: OTHER, organizerId: OTHER, bookedBy: 'Forged user',
      roomName: 'Forged room', status: 'cancelled', isAvailable: true, createdAt: 'yesterday', role: 'admin', employeeId: 999 });
    assert.deepEqual(calls.queries.find(row => row.step === 'insert').params,
      [1, ID, '2026-12-15', '10:00', '11:00', 'Planning meeting']);
    assert.equal(result.booking.bookedBy, 'Ayesha');
    assert.equal(result.booking.roomName, 'Summit Room');
    assert.equal(result.booking.status, 'scheduled');
    assert.equal(JSON.stringify(result).includes('private'), false);
    assert.equal(calls.queries.some(row => /public.employees/.test(row.sql)), false);
  }
});

test('SQL uses read-committed isolation, a room mutex, native TIME precision and bound values', async () => {
  const { service, calls } = fixture();
  const purpose = "Planning'); DELETE FROM meetings; --";
  await service.createBooking('token', { ...input, purpose });
  const query = step => calls.queries.find(row => row.step === step);
  assert.equal(query('BEGIN').sql, 'BEGIN ISOLATION LEVEL READ COMMITTED');
  assert.match(query('profile').sql, /FOR SHARE OF profile, application_role$/);
  assert.match(query('room').sql, /WHERE id = \$1 FOR UPDATE$/);
  assert.match(query('overlap').sql, /room_id = \$1 AND meeting_date = \$2::date/);
  assert.match(query('overlap').sql, /status IS DISTINCT FROM 'cancelled'/);
  assert.match(query('overlap').sql, /start_time < \$4::time AND end_time > \$3::time/);
  assert.equal(query('overlap').sql.includes('to_char'), false);
  assert.match(query('insert').sql, /\$6, 'scheduled'\)/);
  assert.equal(query('insert').params[5], purpose);
  assert.equal(query('insert').sql.includes(purpose), false);
});

test('equal, contained and partial overlaps block a booking regardless of organizer', async () => {
  for (const row of [existing('10:00', '11:00'), existing('09:00', '12:00'), existing('10:15', '10:45'),
    existing('09:30', '10:30'), existing('10:30', '11:30', { bookedById: ID })]) {
    const { service, calls, state } = fixture({ bookings: [row] });
    await assert.rejects(service.createBooking('token', input), error => hasCode(ERROR_CODES.CONFLICT)(error)
      && Boolean(error.fieldErrors.form));
    assert.equal(calls.events.includes('insert'), false);
    assert.equal(state.bookings.length, 1);
  }
});

test('adjacent reservations and equal times on different dates/rooms remain bookable', async () => {
  for (const row of [existing('09:00', '10:00'), existing('11:00', '12:00'),
    existing('10:00', '11:00', { date: '2026-12-16' }), existing('10:00', '11:00', { roomId: 2 })]) {
    const { service, state } = fixture({ bookings: [row] });
    await service.createBooking('token', input);
    assert.equal(state.bookings.length, 2);
  }
});

test('only explicitly cancelled reservations release a slot; scheduled, completed and null statuses block it', async () => {
  const cancelled = fixture({ bookings: [existing('10:00', '11:00', { status: 'cancelled' })] });
  await cancelled.service.createBooking('token', input);
  for (const status of ['scheduled', 'completed', null]) {
    const { service } = fixture({ bookings: [existing('10:00', '11:00', { status })] });
    await assert.rejects(service.createBooking('token', input), hasCode(ERROR_CODES.CONFLICT));
  }
});

test('a stored overlap of one microsecond cannot be lost by formatting times to minutes', async () => {
  const overlapping = fixture({ bookings: [existing('09:00:00', '10:00:00.000001')] });
  await assert.rejects(overlapping.service.createBooking('token', input), hasCode(ERROR_CODES.CONFLICT));
  const separate = fixture({ bookings: [existing('11:00:00.000001', '12:00:00')] });
  await separate.service.createBooking('token', input);
});

test('missing rooms return NOT_FOUND and maintenance/null availability rejects a stale available-room form', async () => {
  const missing = fixture({ roomRows: [] });
  await assert.rejects(missing.service.createBooking('token', input), hasCode(ERROR_CODES.NOT_FOUND));
  for (const isAvailable of [false, null, undefined, 'true']) {
    const { service, calls } = fixture({ roomRows: [{ ...availableRooms[0], isAvailable }] });
    await assert.rejects(service.createBooking('token', { ...input, isAvailable: true }), hasCode(ERROR_CODES.CONFLICT));
    assert.equal(calls.events.includes('overlap'), false);
  }
});

test('availability is read after a room lock wait rather than from an earlier cached room list', async () => {
  const { service, calls } = fixture({ afterRoomLock({ state }) { state.rooms[0].isAvailable = false; } });
  await assert.rejects(service.createBooking('token', input), hasCode(ERROR_CODES.CONFLICT));
  assert.equal(calls.events.includes('insert'), false);
});

test('new room names and current profile names, not stale session or form names, appear in the result', async () => {
  const { service } = fixture({ currentProfile: { ...profile, name: 'Updated name' },
    roomRows: [{ ...availableRooms[0], name: 'Renamed room' }] });
  const { booking } = await service.createBooking('token', input);
  assert.equal(booking.bookedBy, 'Updated name');
  assert.equal(booking.roomName, 'Renamed room');
});

test('missing/inactive/unsupported verified users and invalid forms fail before opening a connection', async () => {
  for (const [options, values, code] of [[{ user: null }, input, ERROR_CODES.UNAUTHENTICATED],
    [{ user: { ...actor, active: false } }, input, ERROR_CODES.FORBIDDEN],
    [{ user: { ...actor, role: 'forged' } }, input, ERROR_CODES.FORBIDDEN],
    [{}, { ...input, roomId: 'room-1' }, ERROR_CODES.VALIDATION_ERROR],
    [{}, { ...input, date: '2026-12-12' }, ERROR_CODES.VALIDATION_ERROR],
    [{}, { ...input, endTime: input.startTime }, ERROR_CODES.VALIDATION_ERROR]]) {
    const { service, calls } = fixture(options);
    await assert.rejects(service.createBooking('token', values), hasCode(code));
    assert.equal(calls.events.includes('connect'), false);
  }
});

test('fresh profile deactivation, removal and unsupported roles deny a previously verified user', async () => {
  for (const currentProfile of [null, { ...profile, active: false }, { ...profile, role: 'Owner' }, { ...profile, id: OTHER }]) {
    const { service, calls } = fixture({ currentProfile });
    await assert.rejects(service.createBooking('token', input), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.events.includes('room'), false);
    assert.ok(calls.events.includes('ROLLBACK'));
  }
});

test('the start minute is rechecked after waiting for the room lock', async () => {
  let now = Date.parse('2026-12-13T03:59:59Z'); // 09:59.
  const { service, calls } = fixture({ clock: () => now, afterRoomLock() { now = Date.parse('2026-12-13T04:00:00Z'); } });
  await assert.rejects(service.createBooking('token', { ...input, date: '2026-12-13' }), error =>
    hasCode(ERROR_CODES.VALIDATION_ERROR)(error) && Boolean(error.fieldErrors.startTime));
  assert.equal(calls.events.includes('overlap'), false);
});

test('a conflict-query delay crossing the start minute is rechecked immediately before inserting', async () => {
  let now = Date.parse('2026-12-13T03:59:59Z');
  const { service, calls } = fixture({ clock: () => now, afterOverlap() { now = Date.parse('2026-12-13T04:00:00Z'); } });
  await assert.rejects(service.createBooking('token', { ...input, date: '2026-12-13' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.ok(calls.events.includes('overlap'));
  assert.equal(calls.events.includes('insert'), false);
});

test('a lock wait crossing office midnight invalidates yesterday’s booking date', async () => {
  let now = Date.parse('2026-12-31T17:57:59Z');
  const { service, calls } = fixture({ clock: () => now, afterRoomLock() { now = Date.parse('2026-12-31T18:00:00Z'); } });
  await assert.rejects(service.createBooking('token', { ...input, date: '2026-12-31', startTime: '23:58', endTime: '23:59' }),
    error => hasCode(ERROR_CODES.VALIDATION_ERROR)(error) && Boolean(error.fieldErrors.date));
  assert.equal(calls.events.includes('insert'), false);
});

test('two concurrent overlapping requests for one room serialize and only one booking commits', { timeout: 2000 }, async () => {
  const firstLocked = Promise.withResolvers();
  const secondAttempt = Promise.withResolvers();
  let attempts = 0;
  const { service, calls, state } = fixture({ usersByToken: { first: actor, second: { ...actor, id: OTHER } },
    profilesById: { [ID]: profile, [OTHER]: { ...profile, id: OTHER, name: 'Hasan' } },
    onRoomAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
    async afterRoomLock() { if (attempts === 1) { firstLocked.resolve(); await secondAttempt.promise; } },
  });
  const first = service.createBooking('first', input);
  await firstLocked.promise;
  const second = service.createBooking('second', input);
  const results = await Promise.allSettled([first, second]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].reason.code, ERROR_CODES.CONFLICT);
  assert.equal(state.bookings.length, 1);
  assert.equal(state.bookings[0].bookedById, ID);
  assert.equal(calls.events.filter(step => step === 'insert').length, 1);
});

test('concurrent adjacent reservations for one room both commit after serialization', { timeout: 2000 }, async () => {
  const firstLocked = Promise.withResolvers();
  const secondAttempt = Promise.withResolvers();
  let attempts = 0;
  const { service, state } = fixture({
    onRoomAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
    async afterRoomLock() { if (attempts === 1) { firstLocked.resolve(); await secondAttempt.promise; } },
  });
  const first = service.createBooking('first', input);
  await firstLocked.promise;
  const second = service.createBooking('second', { ...input, startTime: '11:00', endTime: '12:00' });
  await Promise.all([first, second]);
  assert.equal(state.bookings.length, 2);
});

test('different rooms use independent mutexes so simultaneous equal-time reservations can both commit', { timeout: 2000 }, async () => {
  const bothLocked = Promise.withResolvers();
  let locked = 0;
  const { service, state } = fixture({ async afterRoomLock() {
    if (++locked === 2) bothLocked.resolve();
    await bothLocked.promise;
  } });
  await Promise.all([service.createBooking('first', input), service.createBooking('second', { ...input, roomId: 2 })]);
  assert.equal(state.bookings.length, 2);
  assert.deepEqual(state.bookings.map(row => row.roomId).sort(), [1, 2]);
});

test('malformed overlap responses, room names and inserted records fail closed and roll back', async () => {
  for (const options of [{ overlapResult: null }, { overlapResult: 'false' }, { missingInsert: true },
    { roomRows: [{ ...availableRooms[0], name: '' }] }, { corruptInsert: { id: 0 } },
    { corruptInsert: { bookedById: OTHER } }, { corruptInsert: { roomId: 2 } }, { corruptInsert: { date: '2026-12-16' } },
    { corruptInsert: { startTime: '10:30' } }, { corruptInsert: { endTime: '11:30' } },
    { corruptInsert: { purpose: 'Changed purpose' } }, { corruptInsert: { status: 'completed' } },
    { corruptInsert: { createdAt: null } }, { corruptInsert: { createdAt: new Date(NaN) } }]) {
    const { service, state, calls } = fixture(options);
    await assert.rejects(service.createBooking('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(state.bookings.length, 0);
    assert.ok(calls.events.includes('ROLLBACK'));
    assert.equal(calls.events.includes('COMMIT'), false);
  }
});

test('database failures at every phase return safe errors, release the client and leave no partial booking', async () => {
  for (const step of ['connect', 'BEGIN', 'timeout', 'profile', 'room', 'overlap', 'insert', 'COMMIT']) {
    const original = new Error(`private database and credential detail at ${step}`);
    const { service, state, calls } = fixture({ failures: { [step]: original } });
    await assert.rejects(service.createBooking('private-token', input), error => {
      assert.equal(error.code, ERROR_CODES.SERVICE_UNAVAILABLE);
      assert.equal(error.cause, original);
      assert.equal(JSON.stringify(error).includes('private'), false);
      return true;
    });
    assert.equal(state.bookings.length, 0);
    if (!['connect', 'BEGIN'].includes(step)) assert.ok(calls.events.includes('ROLLBACK'));
    if (step !== 'connect') assert.equal(calls.releases.length, 1);
  }
});

test('a failed rollback discards the connection and preserves the original failure as a private cause', async () => {
  const original = new Error('private insert failure');
  const rollback = new Error('private rollback failure');
  const { service, calls } = fixture({ failures: { insert: original, ROLLBACK: rollback } });
  await assert.rejects(service.createBooking('token', input), error => error.cause === original);
  assert.deepEqual(calls.releases, [rollback]);
});

test('session errors retain their safe code and unexpected provider failures never reach the database', async () => {
  const safe = new AppError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in.');
  const denied = fixture({ sessionError: safe });
  await assert.rejects(denied.service.createBooking('token', input), error => error === safe);
  const unavailable = fixture({ sessionError: new Error('private provider detail') });
  await assert.rejects(unavailable.service.createBooking('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  for (const { calls } of [denied, unavailable]) assert.equal(calls.events.includes('connect'), false);
});

test('a lost commit reply is not automatically retried and a later same-slot request cannot duplicate the booking', async () => {
  const { service, state, calls } = fixture({ commitThenFail: true });
  await assert.rejects(service.createBooking('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.equal(state.bookings.length, 1);
  await assert.rejects(service.createBooking('token', input), hasCode(ERROR_CODES.CONFLICT));
  assert.equal(state.bookings.length, 1);
  assert.equal(calls.events.filter(step => step === 'insert').length, 1);
});
