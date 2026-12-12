const { isCalendarDate, officeToday } = require('../lib/calendar-date');

const OFFICE_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Booking forms use exact, minute-resolution 24-hour times on one calendar date. */
function isBookingTime(value) {
  return typeof value === 'string' && value.length === 5 && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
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

module.exports = { isBookingTime, officeDateTime, bookingIntervalsOverlap };
