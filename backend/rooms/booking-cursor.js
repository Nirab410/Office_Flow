const { isCalendarDate } = require('../lib/calendar-date');
const { storedTimeMicroseconds, formatStoredTime } = require('./calendar');

function encodeBookingCursor({ date, startTime, id }) {
  const time = storedTimeMicroseconds(startTime);
  if (!isCalendarDate(date) || time === null || time >= 86400000000
    || !Number.isInteger(id) || id < 1 || id > 2147483647) throw new TypeError('Invalid booking cursor.');
  return Buffer.from(JSON.stringify({ date, startTime: formatStoredTime(startTime), id })).toString('base64url');
}

function decodeBookingCursor(value) {
  if (typeof value !== 'string' || !value.length || value.length > 180 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new TypeError('Invalid booking cursor.');
  }
  const cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  if (!cursor || encodeBookingCursor(cursor) !== value) throw new TypeError('Invalid booking cursor.');
  return cursor;
}

module.exports = { encodeBookingCursor, decodeBookingCursor };
