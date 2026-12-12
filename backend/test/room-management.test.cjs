const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRoomRepository } = require('../repositories/rooms');
const { createRoomService } = require('../rooms/service');
const { validateRoomListInput } = require('../rooms/validation');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const NOW = Date.parse('2026-12-13T04:00:00Z');
const actor = { id: ID, name: 'Ayesha', email: 'ayesha@example.com', role: 'manager', active: true };
const profile = { id: ID, name: 'Ayesha', role: 'Manager', active: true };
const room = (id, name, extra = {}) => ({ id, name, location: 'Floor 5', capacity: 12, amenities: 'Whiteboard',
  isAvailable: true, createdAt: new Date(NOW), privateDiagnostic: 'private SQL detail', ...extra });
const data = [room(1, 'Summit Room'), room(2, 'Focus Room', { isAvailable: false }),
  room(3, 'Legacy Room', { location: null, amenities: null, isAvailable: null, createdAt: null }), room(4, 'Team Room')];
const input = { name: 'Studio', location: 'Floor 2', capacity: '8', amenities: 'Display', status: 'Available' };
const history = [{ id: 41, roomId: 1, bookedById: ID, date: '2026-12-20', startTime: '10:00', endTime: '11:00',
  purpose: 'Existing meeting', status: 'scheduled', participants: [17] }];
const hasCode = code => error => error instanceof AppError && error.code === code;

/** Real SQL/repository with transactional room changes and catalog/room locks shared with booking creation. */
function fixture({ user = actor, currentProfile = profile, roomRows = data, bookings = history, failures = {},
  forcedRows, forcedRoom, nameTakenResult, missingWrite = false, corruptWrite, sessionError, commitThenFail = false,
  afterCatalogLock, onCatalogAttempt, afterRoomLock, onRoomAttempt } = {}) {
  const state = { rooms: structuredClone(roomRows), bookings: structuredClone(bookings) };
  const calls = { events: [], queries: [], tokens: [], releases: [] };
  const tails = new Map();
  let nextId = 10;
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
    const updates = new Map(), inserts = [], pendingBookings = [], unlocks = [];
    const view = () => [...state.rooms.map(row => updates.get(row.id) ?? row), ...inserts];
    const releaseLocks = () => { while (unlocks.length) unlocks.pop()(); };
    return {
      async query(sql, params) {
        const text = sql.replace(/\s+/g, ' ').trim();
        const step = text.startsWith('BEGIN') ? 'BEGIN' : text.startsWith('SET LOCAL') ? 'timeout'
          : text.includes('FROM public.app_users AS profile') ? 'profile'
            : text.startsWith('SELECT pg_advisory_xact_lock') ? 'catalog'
              : text.endsWith('AS taken') ? 'name'
                : text.startsWith('INSERT INTO public.meeting_rooms') ? 'insertRoom'
                  : text.startsWith('UPDATE public.meeting_rooms') ? 'updateRoom'
                    : text.includes('FROM public.meeting_rooms') ? (text.endsWith('FOR UPDATE') ? 'room'
                      : text.includes('WHERE id = $1') ? 'get' : 'list')
                      : text.startsWith('SELECT EXISTS') ? 'overlap'
                        : text.startsWith('INSERT INTO public.meetings') ? 'booking' : text;
        calls.events.push(step); calls.queries.push({ step, sql: text, params });
        if (failures[step]) throw failures[step];
        if (step === 'profile') return { rows: currentProfile ? [currentProfile] : [] };
        if (step === 'catalog') {
          onCatalogAttempt?.(); unlocks.push(await acquire('catalog')); await afterCatalogLock?.();
        }
        if (step === 'room') {
          onRoomAttempt?.(); unlocks.push(await acquire(`room:${params[0]}`)); await afterRoomLock?.();
          const row = view().find(row => row.id === params[0]);
          return { rows: row ? [structuredClone(row)] : [] };
        }
        if (step === 'name') {
          const taken = view().some(row => row.id !== params[1] && row.name.toLowerCase() === params[0].toLowerCase());
          return { rows: nameTakenResult === null ? [] : [{ taken: nameTakenResult === undefined ? taken : nameTakenResult }] };
        }
        if (step === 'get') {
          const row = forcedRoom === undefined ? view().find(row => row.id === params[0]) : forcedRoom;
          return { rows: row ? [structuredClone(row)] : [] };
        }
        if (step === 'list') {
          if (forcedRows !== undefined) return { rows: forcedRows };
          const [availability, afterId, limit] = params;
          return { rows: view().filter(row => (availability === null || row.isAvailable === availability)
            && (afterId === null || row.id > afterId)).sort((a, b) => a.id - b.id).slice(0, limit).map(row => structuredClone(row)) };
        }
        if (step === 'insertRoom' || step === 'updateRoom') {
          if (missingWrite) return { rows: [], rowCount: 0 };
          const editing = step === 'updateRoom';
          const previous = editing ? view().find(row => row.id === params[0]) : undefined;
          if (editing && !previous) return { rows: [], rowCount: 0 };
          const [name, location, capacity, amenities, isAvailable] = editing ? params.slice(1) : params;
          const saved = { ...previous, id: editing ? previous.id : nextId++, name, location, capacity, amenities,
            isAvailable, createdAt: editing ? previous.createdAt : new Date(NOW) };
          if (editing) updates.set(saved.id, saved); else inserts.push(saved);
          return { rows: [{ ...saved, ...corruptWrite }], rowCount: 1 };
        }
        if (step === 'overlap') {
          const [roomId, date, startTime, endTime] = params;
          return { rows: [{ overlaps: state.bookings.some(row => row.roomId === roomId && row.date === date
            && row.status !== 'cancelled' && row.startTime < endTime && row.endTime > startTime) }] };
        }
        if (step === 'booking') {
          const saved = { id: 100, roomId: params[0], bookedById: params[1], date: params[2], startTime: params[3],
            endTime: params[4], purpose: params[5], status: 'scheduled', createdAt: new Date(NOW) };
          pendingBookings.push(saved); return { rows: [saved], rowCount: 1 };
        }
        if (step === 'COMMIT') {
          state.rooms = [...state.rooms.map(row => updates.get(row.id) ?? row), ...inserts];
          state.bookings.push(...pendingBookings);
          updates.clear(); inserts.length = 0; pendingBookings.length = 0; releaseLocks();
          if (commitThenFail) throw new Error('private lost commit reply');
        }
        if (step === 'ROLLBACK') { updates.clear(); inserts.length = 0; pendingBookings.length = 0; releaseLocks(); }
        return { rows: [] };
      },
      release(error) { calls.events.push('release'); calls.releases.push(error); releaseLocks(); },
    };
  }, async query() { assert.fail('room operations require their checked-out transaction client'); } } });
  const service = createRoomService({ rooms: repository, now: () => NOW, sessions: { async verifySession(token) {
    calls.events.push('verifySession'); calls.tokens.push(token);
    if (sessionError) throw sessionError;
    return { user };
  } } });
  return { service, calls, state };
}

test('every supported role can browse room cards with public fields and bounded ID pagination', async () => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['hr', 'HR'], ['manager', 'Manager'], ['admin', 'Admin']]) {
    const { service, calls } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    const first = await service.listRooms('private-token', { limit: '2' });
    assert.deepEqual(first.rooms.map(row => row.id), [1, 2]);
    assert.deepEqual(first.pagination, { limit: 2, hasMore: true, nextAfterId: 2 });
    const second = await service.listRooms('token', { limit: 2, afterId: first.pagination.nextAfterId });
    assert.deepEqual(second.rooms.map(row => row.id), [3, 4]);
    assert.equal(second.pagination.hasMore, false);
    assert.equal(JSON.stringify(first).includes('private'), false);
    assert.deepEqual(calls.tokens, ['private-token', 'token']);
    assert.deepEqual(calls.queries.find(row => row.step === 'list').params, [null, null, 3]);
  }
});

test('available/maintenance filters apply before limits and null availability is not advertised as available', async () => {
  const { service } = fixture();
  assert.deepEqual((await service.listRooms('token', { status: 'Available' })).rooms.map(row => row.id), [1, 4]);
  assert.deepEqual((await service.listRooms('token', { status: 'maintenance' })).rooms.map(row => row.id), [2]);
  assert.deepEqual((await service.getRoom('token', '3')).room, { id: 3, name: 'Legacy Room', location: null,
    capacity: 12, amenities: '', status: null, createdAt: null });
});

test('missing room lookups return NOT_FOUND and empty catalogs have no next page', async () => {
  const { service } = fixture({ roomRows: [] });
  await assert.rejects(service.getRoom('token', 1), hasCode(ERROR_CODES.NOT_FOUND));
  assert.deepEqual(await service.listRooms('token'), { rooms: [], pagination: { limit: 20, hasMore: false, nextAfterId: null } });
});

test('managers/admins create rooms with schema mappings, a catalog lock and server-owned identity/timestamps', async () => {
  for (const [role, databaseRole] of [['manager', 'Manager'], ['admin', 'Admin']]) {
    const { service, calls, state } = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    assert.deepEqual(await service.createRoom('token', { ...input, id: 99, isAvailable: false, role: 'admin', createdAt: 'yesterday' }), {
      room: { id: 10, name: 'Studio', location: 'Floor 2', capacity: 8, amenities: 'Display', status: 'available', createdAt: new Date(NOW).toISOString() },
    });
    assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'catalog', 'name', 'insertRoom', 'COMMIT', 'release']);
    assert.deepEqual(calls.queries.find(row => row.step === 'insertRoom').params, ['Studio', 'Floor 2', 8, 'Display', true]);
    assert.equal(state.rooms.length, 5);
  }
});

test('maintenance edits preserve reservations, participant records and the room creation timestamp', async () => {
  const { service, state, calls } = fixture();
  const before = structuredClone(state.bookings);
  const result = await service.updateRoom('token', '1', { ...input, name: 'Renamed Summit', status: 'Maintenance' });
  assert.equal(result.room.id, 1); assert.equal(result.room.status, 'maintenance');
  assert.equal(result.room.createdAt, new Date(NOW).toISOString());
  assert.deepEqual(state.bookings, before);
  assert.deepEqual(calls.events, ['verifySession', 'connect', 'BEGIN', 'timeout', 'profile', 'catalog', 'room', 'name', 'updateRoom', 'COMMIT', 'release']);
  assert.deepEqual(calls.queries.find(row => row.step === 'updateRoom').params, [1, 'Renamed Summit', 'Floor 2', 8, 'Display', false]);
  assert.equal(calls.queries.some(row => /^(UPDATE|DELETE|INSERT INTO) public.meetings\b/.test(row.sql)), false);
  assert.equal(state.rooms[0].isAvailable, false);
});

test('edits allow unchanged/case-only names, maintenance-to-available changes and repairing nullable legacy details', async () => {
  const { service } = fixture();
  assert.equal((await service.updateRoom('token', 1, { ...input, name: 'SUMMIT ROOM' })).room.name, 'SUMMIT ROOM');
  assert.equal((await service.updateRoom('token', 2, { ...input, name: 'Focus Room' })).room.status, 'available');
  assert.equal((await service.updateRoom('token', 3, { ...input, name: 'Legacy Room' })).room.createdAt, null);
});

test('name collisions ignore case across availability states and exclude only the edited room', async () => {
  for (const name of ['summit room', 'FOCUS ROOM']) {
    const { service, state } = fixture();
    await assert.rejects(service.createRoom('token', { ...input, name }), error => hasCode(ERROR_CODES.CONFLICT)(error)
      && Boolean(error.fieldErrors.name));
    await assert.rejects(service.updateRoom('token', 4, { ...input, name }), hasCode(ERROR_CODES.CONFLICT));
    assert.equal(state.rooms.length, 4); assert.equal(state.rooms[3].name, 'Team Room');
  }
});

test('room management uses transaction advisory locks, stable lock order and bound name/description values', async () => {
  const { service, calls } = fixture();
  const name = "Studio'); DELETE FROM meetings; --";
  await service.updateRoom('token', 1, { ...input, name, amenities: "Display'; DROP TABLE rooms; --" });
  const query = step => calls.queries.find(row => row.step === step);
  assert.match(query('catalog').sql, /^SELECT pg_advisory_xact_lock\(\$1::integer, \$2::integer\)$/);
  assert.deepEqual(query('catalog').params, [0x4f464c4f, 1]);
  assert.ok(calls.events.indexOf('catalog') < calls.events.indexOf('room'));
  assert.match(query('name').sql, /lower\(room_name\) = lower\(\$1\) AND \(\$2::integer IS NULL OR id <> \$2\)/);
  assert.deepEqual(query('name').params, [name, 1]);
  assert.equal(query('updateRoom').sql.includes(name), false);
  assert.match(query('updateRoom').sql, /SET room_name = \$2, location = \$3, capacity = \$4, description = \$5, is_available = \$6/);
  assert.equal(query('updateRoom').sql.includes('created_at ='), false);
});

test('read queries bind filters, order before limiting and accept a room route ID as an int4 only', async () => {
  const { service, calls } = fixture();
  await service.listRooms('token', { status: 'maintenance', afterId: '1', limit: 1 });
  assert.deepEqual(calls.queries.find(row => row.step === 'list').params, [false, 1, 2]);
  assert.match(calls.queries.find(row => row.step === 'list').sql, /ORDER BY id LIMIT \$3::integer$/);
  assert.equal((await service.getRoom('token', '1')).room.id, 1);
  assert.deepEqual(calls.queries.find(row => row.step === 'get').params, [1]);
});

test('employees/HR cannot manage rooms even with forged body roles or a changed verified role', async () => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['hr', 'HR']]) {
    const initial = fixture({ user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    await assert.rejects(initial.service.createRoom('token', { ...input, role: 'admin' }), hasCode(ERROR_CODES.FORBIDDEN));
    await assert.rejects(initial.service.updateRoom('token', 1, input), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(initial.calls.events.includes('connect'), false);
    const downgraded = fixture({ currentProfile: { ...profile, role: databaseRole } });
    await assert.rejects(downgraded.service.createRoom('token', input), hasCode(ERROR_CODES.FORBIDDEN));
    await assert.rejects(downgraded.service.updateRoom('token', 1, input), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(downgraded.calls.events.includes('catalog'), false);
  }
});

test('concurrent case-insensitive duplicate creation commits one room and returns one conflict', { timeout: 2000 }, async () => {
  const firstLocked = Promise.withResolvers(), secondAttempt = Promise.withResolvers();
  let attempts = 0;
  const { service, state } = fixture({
    onCatalogAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
    async afterCatalogLock() { if (attempts === 1) { firstLocked.resolve(); await secondAttempt.promise; } },
  });
  const first = service.createRoom('first', input); await firstLocked.promise;
  const second = service.createRoom('second', { ...input, name: 'STUDIO' });
  const results = await Promise.allSettled([first, second]);
  assert.equal(results[0].status, 'fulfilled'); assert.equal(results[1].reason.code, ERROR_CODES.CONFLICT);
  assert.equal(state.rooms.filter(row => row.name.toLowerCase() === 'studio').length, 1);
});

test('concurrent renames of different rooms to the same folded name cannot commit duplicates', { timeout: 2000 }, async () => {
  const firstLocked = Promise.withResolvers(), secondAttempt = Promise.withResolvers();
  let attempts = 0;
  const { service, state } = fixture({
    onCatalogAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
    async afterCatalogLock() { if (attempts === 1) { firstLocked.resolve(); await secondAttempt.promise; } },
  });
  const first = service.updateRoom('first', 1, input); await firstLocked.promise;
  const second = service.updateRoom('second', 2, { ...input, name: 'studio' });
  const results = await Promise.allSettled([first, second]);
  assert.equal(results[0].status, 'fulfilled'); assert.equal(results[1].reason.code, ERROR_CODES.CONFLICT);
  assert.equal(state.rooms.filter(row => row.name.toLowerCase() === 'studio').length, 1);
  assert.equal(state.rooms[1].name, 'Focus Room');
});

test('booking waits for maintenance commit; a rolled-back maintenance edit leaves the room bookable', { timeout: 2000 }, async () => {
  for (const fail of [false, true]) {
    const firstLocked = Promise.withResolvers(), secondAttempt = Promise.withResolvers();
    let attempts = 0;
    const { service, state } = fixture({ failures: fail ? { updateRoom: new Error('private update failure') } : {},
      onRoomAttempt() { if (++attempts === 2) secondAttempt.resolve(); },
      async afterRoomLock() { if (attempts === 1) { firstLocked.resolve(); await secondAttempt.promise; } },
    });
    const edit = service.updateRoom('edit', 1, { ...input, name: 'Summit Room', status: 'maintenance' }); await firstLocked.promise;
    const booking = service.createBooking('book', { roomId: 1, date: '2026-12-15', startTime: '10:00', endTime: '11:00', purpose: 'Planning' });
    const results = await Promise.allSettled([edit, booking]);
    if (fail) {
      assert.equal(results[0].reason.code, ERROR_CODES.SERVICE_UNAVAILABLE); assert.equal(results[1].status, 'fulfilled');
      assert.equal(state.rooms[0].isAvailable, true); assert.equal(state.bookings.length, 2);
    } else {
      assert.equal(results[0].status, 'fulfilled'); assert.equal(results[1].reason.code, ERROR_CODES.CONFLICT);
      assert.equal(state.rooms[0].isAvailable, false); assert.deepEqual(state.bookings, history);
    }
  }
});

test('only the known exact-name unique constraint becomes a safe conflict; other database faults stay unavailable', async () => {
  for (const phase of ['insertRoom', 'updateRoom']) {
    for (const constraint of ['meeting_rooms_room_name_key', 'meeting_rooms_pkey']) {
      const original = Object.assign(new Error('private SQL name detail'), { code: '23505', constraint });
      const { service } = fixture({ failures: { [phase]: original } });
      await assert.rejects(phase === 'insertRoom' ? service.createRoom('token', input) : service.updateRoom('token', 1, input), error => {
        assert.equal(error.code, constraint.endsWith('room_name_key') ? ERROR_CODES.CONFLICT : ERROR_CODES.SERVICE_UNAVAILABLE);
        assert.equal(error.cause, original); assert.equal(JSON.stringify(error).includes('private'), false); return true;
      });
    }
  }
});

test('missing edits and invalid form/route/list input never become writes', async () => {
  const missing = fixture();
  await assert.rejects(missing.service.updateRoom('token', 99, input), hasCode(ERROR_CODES.NOT_FOUND));
  assert.equal(missing.calls.events.includes('updateRoom'), false);
  const { service, calls } = fixture();
  await assert.rejects(service.createRoom('token', { ...input, capacity: 0 }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  await assert.rejects(service.updateRoom('token', 'room-1', input), hasCode(ERROR_CODES.VALIDATION_ERROR));
  await assert.rejects(service.getRoom('token', '01'), hasCode(ERROR_CODES.VALIDATION_ERROR));
  await assert.rejects(service.listRooms('token', { status: 'broken' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(calls.events.includes('connect'), false);
});

test('malformed reads, extra page rows and inconsistent write results fail closed with rollback', async () => {
  for (const forcedRows of [null, {}, [data[1], data[0]], [data[0], data[0]], Array.from({ length: 22 }, (_, i) => room(i + 1, 'Room')),
    [room(1, 'Bad', { capacity: 0 })], [room(1, 'Bad', { isAvailable: 'true' })], [room(1, 'Bad', { createdAt: new Date(NaN) })]]) {
    const { service } = fixture({ forcedRows });
    await assert.rejects(service.listRooms('token'), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  }
  const wrong = fixture({ forcedRoom: data[1] });
  await assert.rejects(wrong.service.getRoom('token', 1), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  const cursor = fixture({ forcedRows: [data[0]] });
  await assert.rejects(cursor.service.listRooms('token', { afterId: 1 }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  for (const options of [{ missingWrite: true }, { nameTakenResult: 'false' }, { nameTakenResult: null },
    { corruptWrite: { capacity: 999 } }, { corruptWrite: { name: 'Wrong name' } }, { corruptWrite: { isAvailable: null } },
    { corruptWrite: { createdAt: new Date(NOW + 1) } }]) {
    const { service, state, calls } = fixture(options);
    const before = structuredClone(state);
    await assert.rejects(service.updateRoom('token', 1, input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.deepEqual(state, before); assert.ok(calls.events.includes('ROLLBACK'));
  }
  const missingTimestamp = fixture({ corruptWrite: { createdAt: null } });
  await assert.rejects(missingTimestamp.service.createRoom('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
});

test('all room methods reject disabled/missing identities and current account deactivation', async () => {
  for (const [method, args] of [['listRooms', [{}]], ['getRoom', [1]], ['createRoom', [input]], ['updateRoom', [1, input]]]) {
    for (const user of [null, { ...actor, active: false }, { ...actor, role: 'forged' }]) {
      const { service, calls } = fixture({ user });
      await assert.rejects(service[method]('token', ...args), hasCode(user ? ERROR_CODES.FORBIDDEN : ERROR_CODES.UNAUTHENTICATED));
      assert.equal(calls.events.includes('connect'), false);
    }
    const changed = fixture({ currentProfile: { ...profile, active: false } });
    await assert.rejects(changed.service[method]('token', ...args), hasCode(ERROR_CODES.FORBIDDEN));
  }
});

test('provider/database failures preserve safe errors and leave catalog/reservations unchanged', async () => {
  for (const [method, args, phases] of [['listRooms', [{}], ['list']], ['getRoom', [1], ['get']],
    ['createRoom', [input], ['catalog', 'name', 'insertRoom']], ['updateRoom', [1, input], ['catalog', 'room', 'name', 'updateRoom']]]) {
    const safe = new AppError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in.');
    const denied = fixture({ sessionError: safe });
    await assert.rejects(denied.service[method]('token', ...args), error => error === safe);
    for (const phase of ['connect', 'BEGIN', 'timeout', 'profile', ...phases, 'COMMIT']) {
      const original = new Error('private SQL credentials');
      const { service, state } = fixture({ failures: { [phase]: original } });
      const before = structuredClone(state);
      await assert.rejects(service[method]('token', ...args), error => {
        assert.equal(error.code, ERROR_CODES.SERVICE_UNAVAILABLE); assert.equal(error.cause, original);
        assert.equal(JSON.stringify(error).includes('private'), false); return true;
      });
      assert.deepEqual(state, before);
    }
  }
});

test('rollback failure discards the connection and an uncertain create is not retried automatically', async () => {
  const original = new Error('private room insert failure'), rollback = new Error('private rollback failure');
  const broken = fixture({ failures: { insertRoom: original, ROLLBACK: rollback } });
  await assert.rejects(broken.service.createRoom('token', input), error => error.cause === original);
  assert.deepEqual(broken.calls.releases, [rollback]);
  const uncertain = fixture({ commitThenFail: true });
  await assert.rejects(uncertain.service.createRoom('token', input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.equal(uncertain.state.rooms.filter(row => row.name === 'Studio').length, 1);
  await assert.rejects(uncertain.service.createRoom('token', input), hasCode(ERROR_CODES.CONFLICT));
  assert.equal(uncertain.calls.events.filter(step => step === 'insertRoom').length, 1);
});

test('room list validation accepts bounded canonical filters and excludes caller roles/identity', () => {
  assert.deepEqual(validateRoomListInput(), { status: null, afterId: null, limit: 20 });
  assert.deepEqual(validateRoomListInput({ status: 'Maintenance', afterId: '1', limit: '100', userId: 'forged', role: 'admin' }),
    { status: 'maintenance', afterId: 1, limit: 100 });
  for (const value of [null, [], { status: null }, { status: true }, { status: 'unknown' }, { afterId: '01' },
    { afterId: '1\n' }, { afterId: 0 }, { limit: 101 }, { limit: '1e2' }, { limit: '02' }, { limit: null }]) {
    assert.throws(() => validateRoomListInput(value), hasCode(ERROR_CODES.VALIDATION_ERROR));
  }
});
