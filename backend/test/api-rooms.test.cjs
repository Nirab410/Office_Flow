const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fixture, ID, OTHER, PRIVATE, roomInput, bookingInput, actor, profile } = require('./helpers/room-api-fixture.cjs');

test('all room API routes reject anonymous access before loading a repository', async t => {
  const { request, calls } = await fixture(t);
  for (const [path, method] of [['/rooms', 'GET'], ['/rooms/1', 'GET'], ['/rooms', 'POST'], ['/rooms/1', 'PATCH'],
    ['/room-bookings', 'GET'], ['/room-bookings/10', 'GET'], ['/room-bookings', 'POST'], ['/room-bookings/10/cancel', 'PATCH']]) {
    assert.equal((await request(path, { method, headers: { Cookie: '' } })).status, 401);
  }
  assert.equal(calls.builds, 0);
});

test('room/booking reads use public DTOs, shared visibility, precision and nullable history', async t => {
  const { request, calls } = await fixture(t);
  const rooms = await request('/rooms');
  assert.equal(rooms.status, 200);
  const body = await rooms.json();
  assert.deepEqual(body.rooms.map(value => value.status), ['available', 'maintenance', null]);
  assert.equal(JSON.stringify(body).includes(PRIVATE), false);
  assert.equal(Object.hasOwn(body.rooms[0], 'isAvailable'), false);
  assert.equal(rooms.headers.get('cache-control'), 'no-store');
  const history = await request('/room-bookings?period=all');
  const data = await history.json();
  assert.deepEqual(data.bookings.map(value => value.id), [11, 10, 12]);
  assert.equal(data.bookings[0].bookedById, OTHER);
  assert.equal(data.bookings[2].roomName, null);
  assert.equal(data.bookings[2].bookedById, null);
  assert.equal(data.bookings[2].status, null);
  assert.equal(data.bookings[2].startTime, '23:00:00.000001');
  assert.equal(data.bookings[2].endTime, '24:00');
  assert.equal(data.bookings[2].createdAt, null);
  assert.equal((await (await request('/rooms/1')).json()).room.name, 'Summit');
  assert.equal((await (await request('/room-bookings/10')).json()).booking.id, 10);
  assert.equal(calls.builds, 1);
});

test('room filters and ascending cursors plus chronological booking cursors are bounded', async t => {
  const { request } = await fixture(t);
  const rooms = await (await request('/rooms?limit=1')).json();
  assert.deepEqual(rooms.pagination, { limit: 1, hasMore: true, nextAfterId: 1 });
  assert.deepEqual((await (await request('/rooms?status=available&afterId=1')).json()).rooms, []);
  const first = await (await request('/room-bookings?period=all&limit=1')).json();
  assert.equal(first.bookings[0].id, 11);
  const second = await (await request('/room-bookings?period=all&limit=1&cursor=' + first.pagination.nextCursor)).json();
  assert.equal(second.bookings[0].id, 10);
  assert.equal((await (await request('/room-bookings?period=past')).json()).bookings.length, 1);
  assert.deepEqual((await (await request('/room-bookings?roomId=2')).json()).bookings, []);
});

test('all active roles can book as themselves; creator/status claims do not change ownership', async t => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['hr', 'HR'], ['manager', 'Manager'], ['admin', 'Admin']]) {
    const { request, state } = await fixture(t, { user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    const response = await request('/room-bookings', { method: 'POST', body: { ...bookingInput,
      bookedById: OTHER, organizerId: OTHER, role: 'Admin', status: 'cancelled', roomName: 'Forged' } });
    assert.equal(response.status, 201);
    const { booking } = await response.json();
    assert.equal(booking.bookedById, ID);
    assert.equal(booking.roomName, 'Summit');
    assert.equal(booking.purpose, 'New planning');
    assert.equal(booking.status, 'scheduled');
    assert.equal(state.bookings.at(-1).bookedById, ID);
  }
});

test('booking conflicts reject overlap and maintenance, while adjacent time slots succeed', async t => {
  const { request, state } = await fixture(t);
  assert.equal((await request('/room-bookings', { method: 'POST', body: bookingInput })).status, 201);
  const conflict = await request('/room-bookings', { method: 'POST', body: bookingInput });
  assert.equal(conflict.status, 409);
  assert.ok((await conflict.json()).error.fieldErrors.form);
  assert.equal((await request('/room-bookings', { method: 'POST', body: { ...bookingInput, startTime: '11:00', endTime: '12:00' } })).status, 201);
  const maintenance = await request('/room-bookings', { method: 'POST', body: { ...bookingInput, roomId: 2 } });
  assert.equal(maintenance.status, 409);
  assert.ok((await maintenance.json()).error.fieldErrors.roomId);
  assert.equal((await request('/room-bookings', { method: 'POST', body: { ...bookingInput, roomId: 99 } })).status, 404);
  assert.equal(state.bookings.length, 5);
});

test('cancellation retains history, is idempotent, and frees the slot for another booking', async t => {
  const { request, calls, state } = await fixture(t);
  const first = await request('/room-bookings/10/cancel', { method: 'PATCH', body: { roomId: 2, bookedById: OTHER, status: 'scheduled' } });
  assert.equal(first.status, 200);
  const saved = (await first.json()).booking;
  assert.equal(saved.status, 'cancelled');
  assert.equal(saved.roomId, 1);
  assert.equal(saved.bookedById, ID);
  assert.equal((await request('/room-bookings/10/cancel', { method: 'PATCH' })).status, 200);
  assert.equal(calls.changes.filter(value => value === 'cancelBooking').length, 1);
  assert.equal(state.bookings.length, 3);
  assert.equal((await (await request('/room-bookings?status=cancelled&period=all')).json()).bookings[0].id, 10);
  assert.equal((await request('/room-bookings', { method: 'POST', body: { ...bookingInput, date: '2027-01-10', startTime: '09:00', endTime: '10:00' } })).status, 201);
});

test('Employee/HR can cancel only their own booking; Manager/Admin can cancel foreign and roomless history', async t => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['hr', 'HR'], ['manager', 'Manager'], ['admin', 'Admin']]) {
    const { request } = await fixture(t, { user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    assert.equal((await request('/room-bookings/10/cancel', { method: 'PATCH' })).status, 200);
    const manages = ['manager', 'admin'].includes(role);
    assert.equal((await request('/room-bookings/11/cancel', { method: 'PATCH' })).status, manages ? 200 : 403);
    assert.equal((await request('/room-bookings/12/cancel', { method: 'PATCH' })).status, manages ? 200 : 403);
  }
});

test('only Manager/Admin can create/edit rooms; fresh names and maintenance keep reservations intact', async t => {
  for (const [role, databaseRole] of [['employee', 'Employee'], ['hr', 'HR'], ['manager', 'Manager'], ['admin', 'Admin']]) {
    const { request, state } = await fixture(t, { user: { ...actor, role }, currentProfile: { ...profile, role: databaseRole } });
    const manages = ['manager', 'admin'].includes(role);
    const create = await request('/rooms', { method: 'POST', body: { ...roomInput, id: 99, role: 'Admin', isAvailable: false } });
    assert.equal(create.status, manages ? 201 : 403);
    if (!manages) { assert.equal((await request('/rooms/1', { method: 'PATCH', body: roomInput })).status, 403); continue; }
    const added = (await create.json()).room;
    assert.equal(added.name, 'Studio'); assert.equal(added.status, 'available');
    assert.equal((await request('/rooms', { method: 'POST', body: { ...roomInput, name: 'sTuDiO' } })).status, 409);
    const before = structuredClone(state.bookings);
    const changed = await request('/rooms/1', { method: 'PATCH', body: { ...roomInput, name: 'Summit renamed', status: 'maintenance' } });
    assert.equal(changed.status, 200);
    assert.equal((await (await request('/room-bookings/10')).json()).booking.roomName, 'Summit renamed');
    assert.deepEqual(state.bookings, before);
    assert.equal((await request('/room-bookings', { method: 'POST', body: bookingInput })).status, 409);
    assert.equal((await request('/rooms/1', { method: 'PATCH', body: { ...roomInput, name: 'Summit renamed' } })).status, 200);
    assert.equal((await request('/room-bookings', { method: 'POST', body: bookingInput })).status, 201);
  }
});

test('invalid forms/IDs/cursors fail before lazy repository construction', async t => {
  const { request, calls } = await fixture(t);
  for (const path of ['/rooms/01', '/rooms?limit=0', '/rooms?status=Unknown', '/room-bookings?cursor=bad', '/room-bookings/0']) assert.equal((await request(path)).status, 400);
  assert.equal((await request('/room-bookings', { method: 'POST', body: { ...bookingInput, date: '2000-01-01' } })).status, 400);
  assert.equal((await request('/rooms', { method: 'POST', body: { ...roomInput, capacity: 0 } })).status, 403);
  assert.equal(calls.builds, 0);
});

test('current role downgrades and disabled profiles deny writes even after a verified management session', async t => {
  const downgraded = await fixture(t, { user: { ...actor, role: 'manager' } });
  assert.equal((await downgraded.request('/rooms', { method: 'POST', body: roomInput })).status, 403);
  const disabled = await fixture(t, { currentProfile: { ...profile, active: false } });
  assert.equal((await disabled.request('/rooms')).status, 403);
  assert.equal((await disabled.request('/room-bookings', { method: 'POST', body: bookingInput })).status, 403);
});

test('write Origin/JSON guards and independent rate limits reject before extra service calls', async t => {
  const guarded = await fixture(t);
  assert.equal((await guarded.request('/room-bookings', { method: 'POST', headers: { Origin: 'https://untrusted.example' } })).status, 403);
  assert.equal((await guarded.request('/room-bookings/10/cancel', { method: 'PATCH', headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.deepEqual(guarded.calls.tokens, []);
  const limited = await fixture(t, { user: { ...actor, role: 'manager' }, currentProfile: { ...profile, role: 'Manager' }, bookingLimit: 1, cancellationLimit: 1, managementLimit: 1 });
  for (const [path, method, body] of [['/rooms', 'POST', roomInput], ['/room-bookings', 'POST', bookingInput], ['/room-bookings/10/cancel', 'PATCH', {}]]) {
    assert.ok([200, 201].includes((await limited.request(path, { method, body })).status));
    const response = await limited.request(path, { method, body });
    assert.equal(response.status, 429); assert.ok(Number(response.headers.get('retry-after')) > 0);
  }
  assert.equal(limited.calls.tokens.length, 3);
});

test('storage/commit failures roll back the changes and hide database diagnostics', async t => {
  for (const [failure, path, method, body] of [['insertBooking', '/room-bookings', 'POST', bookingInput],
    ['cancelBooking', '/room-bookings/10/cancel', 'PATCH', {}], ['insertRoom', '/rooms', 'POST', roomInput], ['commit', '/rooms/1', 'PATCH', roomInput]]) {
    const { request, state, calls } = await fixture(t, { user: { ...actor, role: 'manager' }, currentProfile: { ...profile, role: 'Manager' }, failure });
    const before = structuredClone(state);
    const response = await request(path, { method, body });
    assert.equal(response.status, 503); assert.equal((await response.text()).includes(PRIVATE), false);
    assert.deepEqual(state, before); assert.ok(calls.events.includes('rollback'));
  }
});

test('malformed public service results fail closed at every response boundary', async t => {
  const suppliedService = { async listRooms() { return {}; }, async getRoom() { return {}; }, async createRoom() { return {}; },
    async updateRoom() { return {}; }, async listBookings() { return {}; }, async getBooking() { return {}; }, async createBooking() { return {}; }, async cancelBooking() { return {}; } };
  const { request } = await fixture(t, { suppliedService });
  for (const [path, method] of [['/rooms', 'GET'], ['/rooms/1', 'GET'], ['/rooms', 'POST'], ['/rooms/1', 'PATCH'],
    ['/room-bookings', 'GET'], ['/room-bookings/10', 'GET'], ['/room-bookings', 'POST'], ['/room-bookings/10/cancel', 'PATCH']]) assert.equal((await request(path, { method })).status, 503);
});
