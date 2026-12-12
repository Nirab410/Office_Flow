const { isCalendarDate, officeToday } = require('../lib/calendar-date');

const OFFICE_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Booking forms use exact, minute-resolution 24-hour times on one calendar date. */
function isBookingTime(value) {
  return typeof value === 'string' && value.length === 5 && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** PostgreSQL TIME can retain seconds/microseconds and the endpoint 24:00:00. */
function storedTimeMicroseconds(value) {
  if (typeof value !== 'string' || value.length > 15 || value.trim() !== value) return null;
  const match = /^(\d{2}):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,6}))?)?$/.exec(value);
  if (!match) return null;
  const amount = (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0)) * 1000000
    + Number((match[4] ?? '').padEnd(6, '0'));
  return Number(match[1]) <= 24 && amount <= 86400000000 ? amount : null;
}

function formatStoredTime(value) {
  const amount = storedTimeMicroseconds(value);
  if (amount === null) throw new TypeError('Invalid stored booking time.');
  if (amount % 60000000 === 0) return value.slice(0, 5);
  return value.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

function officeDateTime(now = Date.now()) {
  const date = officeToday(now); // Also validates the clock and supported year.
  const parts = Object.fromEntries(OFFICE_TIME.formatToParts(now).map(({ type, value }) => [type, value]));
  const time = `${parts.hour}:${parts.minute}`;
  if (!isBookingTime(time)) throw new TypeError('Booking operations require a valid office clock.');
  return { date, time };
}

function requireInterval(value) {
  if (!value || !isCalendarDate(value.date) || !isBookingTime(value.startTime)
    || !isBookingTime(value.endTime) || value.endTime <= value.startTime) {
    throw new TypeError('Booking intervals require a valid date and ordered times.');
  }
}

/** Compare two same-room form intervals as [start, end); adjacent reservations do not overlap. */
function bookingIntervalsOverlap(first, second) {
  requireInterval(first);
  requireInterval(second);
  return first.date === second.date && first.startTime < second.endTime && first.endTime > second.startTime;
}

module.exports = { isBookingTime, officeDateTime, bookingIntervalsOverlap, storedTimeMicroseconds, formatStoredTime };
