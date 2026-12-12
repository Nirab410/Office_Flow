const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateBookingInput, validateBookingId, validateRoomInput, validateRoomId } = require('../rooms/validation');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const NOW = Date.parse('2026-12-13T04:35:59.999Z'); // 10:35 in Dhaka.
const input = { roomId: 1, date: '2026-12-15', startTime: '10:00', endTime: '11:00', purpose: 'Planning meeting' };
const roomInput = { name: 'Summit Room', location: 'Floor 5', capacity: 12, amenities: 'Whiteboard', status: 'Available' };
const validate = (value, options = {}) => validateBookingInput(value, { now: NOW, ...options });
const invalidField = field => error => error instanceof AppError && error.code === ERROR_CODES.VALIDATION_ERROR
  && Object.hasOwn(error.fieldErrors, field);

test('booking input returns only normalized form fields and excludes claimed organizer, status and audit facts', () => {
  assert.deepEqual(validate({ ...input, roomId: '1', purpose: ' Planning ✓ ', bookedById: 'forged', bookedBy: 'Admin',
    organizerId: 'forged', userId: 'forged', role: 'admin', status: 'completed', roomName: 'Forged room',
    isAvailable: true, id: 42, createdAt: 'now', meetingLink: 'https://example.com' }), { ...input, purpose: 'Planning ✓' });
});

test('booking validation reports every invalid field without exposing private purpose text', () => {
  assert.throws(() => validate({ roomId: 'room-1', date: '2026-02-30', startTime: '9:00', endTime: null,
    purpose: 'PRIVATE PURPOSE\u0000' }), error => {
    assert.equal(error.code, ERROR_CODES.VALIDATION_ERROR);
    assert.deepEqual(Object.keys(error.fieldErrors).sort(), ['date', 'endTime', 'purpose', 'roomId', 'startTime']);
    assert.equal(JSON.stringify(error).includes('PRIVATE PURPOSE'), false);
    return true;
  });
});

test('booking and room forms require object payloads', () => {
  for (const value of [undefined, null, [], '', 42, true]) {
    for (const validator of [validate, validateRoomInput]) {
      assert.throws(() => validator(value), error => error instanceof AppError && error.code === ERROR_CODES.VALIDATION_ERROR);
    }
  }
});

test('bookings require real, exactly formatted calendar dates on or after the office day', () => {
  assert.equal(validate({ ...input, date: '2028-02-29' }).date, '2028-02-29');
  assert.equal(validate({ ...input, date: '9999-12-31' }).date, '9999-12-31');
  for (const date of [null, '', '2026-12-12', '2027-02-29', '0000-01-01', '2026-12-15\n',
    '2026-12-15T00:00:00Z', '2026-2-15', '2026-13-01']) assert.throws(() => validate({ ...input, date }), invalidField('date'));
});

test('today’s start must be later than the current office minute, while a future day can use an earlier time', () => {
  for (const startTime of ['09:00', '10:35']) {
    assert.throws(() => validate({ ...input, date: '2026-12-13', startTime }), invalidField('startTime'));
  }
  assert.equal(validate({ ...input, date: '2026-12-13', startTime: '10:36' }).startTime, '10:36');
  assert.equal(validate(input).startTime, '10:00');
});

test('midnight and New Year validation follow Dhaka rather than the host date', () => {
  const now = Date.parse('2026-12-31T18:00:00Z');
  assert.throws(() => validate({ ...input, date: '2026-12-31' }, { now }), invalidField('date'));
  assert.throws(() => validate({ ...input, date: '2027-01-01', startTime: '00:00' }, { now }), invalidField('startTime'));
  assert.equal(validate({ ...input, date: '2027-01-01', startTime: '00:01', endTime: '00:30' }, { now }).startTime, '00:01');
});

test('same-day end must be strictly later, and seconds, timezones, 24:00 and overnight bookings are rejected', () => {
  for (const endTime of ['09:59', '10:00', '24:00', '11:00:00', '11:00Z', '11:00\n']) {
    assert.throws(() => validate({ ...input, endTime }), invalidField('endTime'));
  }
  assert.throws(() => validate({ ...input, startTime: '23:00', endTime: '01:00' }), invalidField('endTime'));
  assert.throws(() => validate({ ...input, startTime: '10:00:00' }), invalidField('startTime'));
  assert.equal(validate({ ...input, startTime: '00:00', endTime: '23:59' }).endTime, '23:59');
});

test('purpose fits meetings.title: 200 Unicode characters, required, trimmed and single-line', () => {
  assert.equal(validate({ ...input, purpose: '🙂'.repeat(200) }).purpose, '🙂'.repeat(200));
  assert.equal(validate({ ...input, purpose: '  আলোচনা সভা  ' }).purpose, 'আলোচনা সভা');
  for (const purpose of [undefined, null, 42, '', ' ', 'a'.repeat(201), '🙂'.repeat(201), 'bad\ntext',
    'bad\ttext', 'bad\u007ftext', 'bad\u001btext', 'bad\ud800text']) assert.throws(() => validate({ ...input, purpose }), invalidField('purpose'));
});

test('room form normalization preserves only editable fields and normalizes capacity and status', () => {
  assert.deepEqual(validateRoomInput({ ...roomInput, name: ' Summit Room ', location: ' Floor 5 ', capacity: '12',
    amenities: ' First line\nSecond line\t✓ ', id: 99, createdAt: 'now', role: 'admin', isAvailable: false }), {
    name: 'Summit Room', location: 'Floor 5', capacity: 12, amenities: 'First line\nSecond line\t✓', status: 'available',
  });
  assert.deepEqual(validateRoomInput({ ...roomInput, status: 'Maintenance', amenities: undefined, isAvailable: true }), {
    ...roomInput, amenities: '', status: 'maintenance',
  });
});

test('room name/location lengths match the schema and optional amenities have a bounded text limit', () => {
  const result = validateRoomInput({ ...roomInput, name: '🙂'.repeat(100), location: '🙂'.repeat(200), amenities: '🙂'.repeat(5000) });
  assert.equal(Array.from(result.name).length, 100);
  assert.equal(Array.from(result.location).length, 200);
  assert.equal(Array.from(result.amenities).length, 5000);
  for (const [field, values] of [['name', ['', ' ', 'a'.repeat(101), 'bad\nname', 'bad\ud800name']],
    ['location', [null, '', 'a'.repeat(201), 'bad\tlocation']],
    ['amenities', [null, 42, 'a'.repeat(5001), 'bad\u0000text', 'bad\ud800text']]]) {
    for (const value of values) assert.throws(() => validateRoomInput({ ...roomInput, [field]: value }), invalidField(field));
  }
});

test('room capacity accepts only positive whole int4 values and status cannot be omitted or supplied as availability', () => {
  for (const capacity of [1, '1', 2147483647, '2147483647']) assert.equal(validateRoomInput({ ...roomInput, capacity }).capacity, Number(capacity));
  for (const capacity of [undefined, null, 0, -1, 1.5, 2147483648, '01', '1.0', '1e1', '+1', '1\n', ' 1', true, [], NaN, Infinity]) {
    assert.throws(() => validateRoomInput({ ...roomInput, capacity }), invalidField('capacity'));
  }
  for (const status of [undefined, null, true, 'Unavailable', 'toString', 'Available\n']) {
    assert.throws(() => validateRoomInput({ ...roomInput, status, isAvailable: true }), invalidField('status'));
  }
  assert.equal(validateRoomInput({ ...roomInput, status: 'maintenance' }).status, 'maintenance');
});

test('room and booking IDs are bounded numeric database IDs, never demo identifiers or user UUIDs', () => {
  for (const [validator, field] of [[validateRoomId, 'roomId'], [validateBookingId, 'bookingId']]) {
    for (const value of [1, '1', 2147483647, '2147483647']) assert.equal(validator(value), Number(value));
    for (const value of [undefined, null, 0, -1, 1.5, 2147483648, true, [], {}, '01', '1e0', '+1', '1 ', '1\n',
      'room-1', 'booking-1', 'df350f34-70d2-438c-85fa-212c53b6039a']) assert.throws(() => validator(value), invalidField(field));
  }
});
