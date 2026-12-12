const assert = require('node:assert/strict');
const { test } = require('node:test');
const { assertCanReadRooms, assertCanBookRoom, assertCanReadBooking, assertCanManageRooms,
  assertCanCancelBooking, assertRoomBookable } = require('../rooms/permissions');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const actor = (role, extra = {}) => ({ id: ID, role, active: true, ...extra });
const booking = { id: 41, bookedById: OTHER, status: 'scheduled' };
const hasCode = code => error => error instanceof AppError && error.code === code;

test('all four active roles can browse rooms, book their own meeting and read the shared team schedule', () => {
  for (const role of ['employee', 'hr', 'manager', 'admin']) {
    const user = actor(role);
    assertCanReadRooms(user);
    assertCanBookRoom(user);
    assertCanReadBooking(user, booking);
    assertCanReadBooking(user, { ...booking, bookedById: ID });
  }
});

test('only managers and admins can add or edit room configuration', () => {
  for (const role of ['manager', 'admin']) assertCanManageRooms(actor(role));
  for (const role of ['employee', 'hr']) assert.throws(() => assertCanManageRooms(actor(role)), hasCode(ERROR_CODES.FORBIDDEN));
});

test('every role may cancel an owned booking using the organizer user UUID, including case differences', () => {
  for (const role of ['employee', 'hr', 'manager', 'admin']) {
    assertCanCancelBooking(actor(role), { ...booking, bookedById: ID.toUpperCase() });
    assertCanCancelBooking(actor(role, { id: ID.toUpperCase() }), { ...booking, bookedById: ID });
  }
});

test('managers and admins may cancel another organizer or a booking whose organizer was removed', () => {
  for (const role of ['manager', 'admin']) {
    assertCanCancelBooking(actor(role), booking);
    assertCanCancelBooking(actor(role), { ...booking, bookedById: null });
  }
});

test('HR and employees cannot cancel another organizer based on names, numeric employee IDs or editable metadata', () => {
  for (const role of ['employee', 'hr']) {
    const user = actor(role, { name: 'Ayesha', user_metadata: { role: 'admin' }, employeeId: 17 });
    for (const target of [booking, { ...booking, bookedById: null }, { ...booking, bookedById: 17 },
      { ...booking, bookedById: 'employee-1' }, { ...booking, bookedById: `${ID}\n` },
      { ...booking, bookedBy: 'Ayesha', employeeId: ID, organizerRole: 'admin' }]) {
      assert.throws(() => assertCanCancelBooking(user, target), hasCode(ERROR_CODES.FORBIDDEN));
    }
  }
});

test('ownership permission itself does not impose a date restriction on the screen’s Past view', () => {
  assertCanCancelBooking(actor('employee'), { ...booking, bookedById: ID, date: '2025-01-01', status: 'completed' });
});

test('every actor-based policy rejects missing identities, inactive accounts and unsupported roles', () => {
  for (const [user, code] of [[null, ERROR_CODES.UNAUTHENTICATED], [{}, ERROR_CODES.UNAUTHENTICATED],
    [actor('admin', { id: 'admin-1' }), ERROR_CODES.UNAUTHENTICATED],
    [actor('admin', { id: `${ID}\n` }), ERROR_CODES.UNAUTHENTICATED],
    [actor('employee', { active: false }), ERROR_CODES.FORBIDDEN], [actor('hr', { active: null }), ERROR_CODES.FORBIDDEN],
    [actor('Manager'), ERROR_CODES.FORBIDDEN], [actor('toString'), ERROR_CODES.FORBIDDEN]]) {
    for (const check of [() => assertCanReadRooms(user), () => assertCanBookRoom(user), () => assertCanReadBooking(user, booking),
      () => assertCanManageRooms(user), () => assertCanCancelBooking(user, booking)]) assert.throws(check, hasCode(code));
  }
});

test('missing booking records produce NOT_FOUND after authentication', () => {
  for (const target of [undefined, null, [], 'booking']) {
    assert.throws(() => assertCanReadBooking(actor('employee'), target), hasCode(ERROR_CODES.NOT_FOUND));
    assert.throws(() => assertCanCancelBooking(actor('admin'), target), hasCode(ERROR_CODES.NOT_FOUND));
  }
});

test('only an explicit true availability flag permits a new booking', () => {
  assertRoomBookable({ id: 1, isAvailable: true });
  for (const isAvailable of [false, null, undefined, 1, 'true', 'Available']) {
    assert.throws(() => assertRoomBookable({ id: 1, isAvailable, status: 'Available' }), hasCode(ERROR_CODES.CONFLICT));
  }
  for (const room of [undefined, null, [], 1]) assert.throws(() => assertRoomBookable(room), hasCode(ERROR_CODES.NOT_FOUND));
});

test('role downgrade and deactivation alter subsequent permission checks', () => {
  const user = actor('manager');
  assertCanCancelBooking(user, booking);
  user.role = 'hr';
  assert.throws(() => assertCanCancelBooking(user, booking), hasCode(ERROR_CODES.FORBIDDEN));
  assertCanBookRoom(user);
  user.active = false;
  assert.throws(() => assertCanBookRoom(user), hasCode(ERROR_CODES.FORBIDDEN));
});
