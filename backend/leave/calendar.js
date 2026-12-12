const { isCalendarDate } = require('../lib/calendar-date');

const DAY_MS = 86400000;

function requireRange(startDate, endDate) {
  if (!isCalendarDate(startDate) || !isCalendarDate(endDate) || endDate < startDate) {
    throw new TypeError('Leave calculations require a valid ordered calendar date range.');
  }
}

/** UTC date-only arithmetic counts calendar days independently of DST or server timezone. */
function inclusiveDays(startDate, endDate) {
  requireRange(startDate, endDate);
  return (Date.parse(`${endDate}T00:00:00.000Z`) - Date.parse(`${startDate}T00:00:00.000Z`)) / DAY_MS + 1;
}

function splitDaysByYear(startDate, endDate) {
  requireRange(startDate, endDate);
  const result = [];
  for (let year = Number(startDate.slice(0, 4)); year <= Number(endDate.slice(0, 4)); year++) {
    const prefix = String(year).padStart(4, '0');
    const start = startDate > `${prefix}-01-01` ? startDate : `${prefix}-01-01`;
    const end = endDate < `${prefix}-12-31` ? endDate : `${prefix}-12-31`;
    result.push({ year, days: inclusiveDays(start, end) });
  }
  return result;
}

/** The endpoints are inclusive: sharing even one day is an overlap. */
function dateRangesOverlap(startDate, endDate, otherStart, otherEnd) {
  requireRange(startDate, endDate);
  requireRange(otherStart, otherEnd);
  return startDate <= otherEnd && endDate >= otherStart;
}

module.exports = { inclusiveDays, splitDaysByYear, dateRangesOverlap };
