const assert = require('node:assert/strict');
const { test } = require('node:test');
const { isBookingTime, officeDateTime, bookingIntervalsOverlap } = require('../rooms/calendar');

const interval = (startTime, endTime, date = '2026-12-15') => ({ date, startTime, endTime });

test('booking times require exact minute-resolution 24-hour HH:mm values', () => {
  for (const value of ['00:00', '09:05', '12:30', '23:59']) assert.equal(isBookingTime(value), true);
  for (const value of [undefined, null, 1000, '', '9:05', '09:5', '24:00', '12:60', '-1:00', '09:00:00',
    '09:00Z', '09:00+06:00', ' 09:00', '09:00\n', '৯:০০']) assert.equal(isBookingTime(value), false);
});

test('the office clock uses Dhaka rather than UTC or the execution host timezone', () => {
  assert.deepEqual(officeDateTime(Date.parse('2026-12-13T04:35:59.999Z')), { date: '2026-12-13', time: '10:35' });
  assert.deepEqual(officeDateTime(Date.parse('2026-12-13T23:15:00Z')), { date: '2026-12-14', time: '05:15' });
});

test('office midnight is 00:00 and switches both calendar date and year at the same instant', () => {
  assert.deepEqual(officeDateTime(Date.parse('2026-12-31T17:59:59.999Z')), { date: '2026-12-31', time: '23:59' });
  assert.deepEqual(officeDateTime(Date.parse('2026-12-31T18:00:00.000Z')), { date: '2027-01-01', time: '00:00' });
});

test('invalid clocks cannot silently produce an office time for validation', () => {
  for (const now of [null, '2026-12-13', new Date(), NaN, Infinity, -Infinity, 9e15]) {
    assert.throws(() => officeDateTime(now), TypeError);
  }
});

test('equal, partially overlapping and contained intervals overlap in both directions', () => {
  const first = interval('10:00', '11:00');
  for (const second of [interval('10:00', '11:00'), interval('10:30', '11:30'), interval('09:30', '10:30'),
    interval('10:15', '10:45'), interval('09:00', '12:00')]) {
    assert.equal(bookingIntervalsOverlap(first, second), true);
    assert.equal(bookingIntervalsOverlap(second, first), true);
  }
});

test('adjacent slots and equal times on different dates do not overlap', () => {
  const first = interval('10:00', '11:00');
  for (const second of [interval('11:00', '12:00'), interval('09:00', '10:00'),
    interval('10:00', '11:00', '2026-12-16'), interval('12:00', '13:00')]) {
    assert.equal(bookingIntervalsOverlap(first, second), false);
    assert.equal(bookingIntervalsOverlap(second, first), false);
  }
});

test('overlap calculations reject impossible dates, reversed/empty ranges and alternate time formats', () => {
  for (const invalid of [null, {}, interval('11:00', '10:00'), interval('10:00', '10:00'),
    interval('10:00', '11:00', '2027-02-29'), interval('10:00', '11:00', '2026-02-30'),
    interval('10:00:00', '11:00'), interval('23:00', '24:00')]) {
    assert.throws(() => bookingIntervalsOverlap(invalid, interval('10:00', '11:00')), TypeError);
    assert.throws(() => bookingIntervalsOverlap(interval('10:00', '11:00'), invalid), TypeError);
  }
  assert.equal(bookingIntervalsOverlap(interval('10:00', '11:00', '2028-02-29'),
    interval('10:15', '10:45', '2028-02-29')), true);
});
