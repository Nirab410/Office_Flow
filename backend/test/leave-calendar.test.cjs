const assert = require('node:assert/strict');
const { test } = require('node:test');
const { isCalendarDate, officeToday } = require('../lib/calendar-date');
const { inclusiveDays, splitDaysByYear, dateRangesOverlap } = require('../leave/calendar');

test('calendar days include both endpoints, weekends and leap days', () => {
  assert.equal(inclusiveDays('2026-12-12', '2026-12-12'), 1);
  assert.equal(inclusiveDays('2026-12-18', '2026-12-20'), 3);
  assert.equal(inclusiveDays('2028-02-28', '2028-03-01'), 3);
  assert.equal(inclusiveDays('2100-02-28', '2100-03-01'), 2);
  assert.equal(inclusiveDays('2000-02-28', '2000-03-01'), 3);
  assert.equal(inclusiveDays('2026-03-07', '2026-03-09'), 3);
});

test('a year-crossing request is charged only for its days in each year', () => {
  assert.deepEqual(splitDaysByYear('2026-12-30', '2027-01-02'), [{ year: 2026, days: 2 }, { year: 2027, days: 2 }]);
  assert.deepEqual(splitDaysByYear('2026-12-12', '2026-12-12'), [{ year: 2026, days: 1 }]);
  assert.deepEqual(splitDaysByYear('2027-01-01', '2028-12-31'), [{ year: 2027, days: 365 }, { year: 2028, days: 366 }]);
});

test('supported four-digit year boundaries avoid Date.UTC handling years below 100 as 1900-based years', () => {
  assert.equal(inclusiveDays('0001-01-01', '0001-12-31'), 365);
  assert.deepEqual(splitDaysByYear('0099-12-31', '0100-01-01'), [{ year: 99, days: 1 }, { year: 100, days: 1 }]);
  assert.deepEqual(splitDaysByYear('9999-12-31', '9999-12-31'), [{ year: 9999, days: 1 }]);
});

test('year splits neither lose nor double-count days', () => {
  for (const [start, end] of [['2028-02-28', '2030-01-02'], ['2099-12-31', '2100-03-01'], ['0001-12-31', '0002-01-02']]) {
    const total = splitDaysByYear(start, end).reduce((sum, entry) => sum + entry.days, 0);
    assert.equal(total, inclusiveDays(start, end));
  }
});

test('overlap includes shared endpoints and containment, while adjacent dates do not overlap', () => {
  assert.equal(dateRangesOverlap('2026-12-18', '2026-12-20', '2026-12-20', '2026-12-22'), true);
  assert.equal(dateRangesOverlap('2026-12-18', '2026-12-22', '2026-12-19', '2026-12-20'), true);
  assert.equal(dateRangesOverlap('2026-12-18', '2026-12-18', '2026-12-18', '2026-12-18'), true);
  assert.equal(dateRangesOverlap('2026-12-18', '2026-12-20', '2026-12-21', '2026-12-22'), false);
  assert.equal(dateRangesOverlap('2026-12-21', '2026-12-22', '2026-12-18', '2026-12-20'), false);
});

test('invalid or reversed ranges fail explicitly instead of producing NaN or normalized dates', () => {
  for (const [start, end] of [['2026-02-30', '2026-03-01'], ['2026-12-20', '2026-12-19'],
    ['2026-12-12\n', '2026-12-13'], ['0000-01-01', '0001-01-01'], [null, '2026-12-13']]) {
    assert.throws(() => inclusiveDays(start, end), TypeError);
    assert.throws(() => splitDaysByYear(start, end), TypeError);
    assert.throws(() => dateRangesOverlap('2026-12-01', '2026-12-31', start, end), TypeError);
  }
});

test('shared calendar validation accepts only real, exactly formatted date strings', () => {
  assert.equal(isCalendarDate('2028-02-29'), true);
  assert.equal(isCalendarDate('2100-02-29'), false);
  for (const value of ['2026-4-01', '2026-04-31', '2026-12-12T00:00:00Z', '2026-12-12\n', '0000-12-12', {}]) {
    assert.equal(isCalendarDate(value), false);
  }
});

test('the office day switches at Dhaka midnight, including New Year', () => {
  assert.equal(officeToday(Date.parse('2026-12-12T17:59:59Z')), '2026-12-12');
  assert.equal(officeToday(Date.parse('2026-12-12T18:00:00Z')), '2026-12-13');
  assert.equal(officeToday(Date.parse('2026-12-31T18:00:00Z')), '2027-01-01');
  for (const now of [NaN, Infinity, '2026-12-12', null]) assert.throws(() => officeToday(now), TypeError);
});
