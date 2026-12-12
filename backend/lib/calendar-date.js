const OFFICE_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Calendar validation avoids JavaScript silently rolling February 30 into March. */
function isCalendarDate(value) {
  if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

function officeToday(now = Date.now()) {
  if (typeof now !== 'number' || !Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) {
    throw new TypeError('Calendar operations require a valid clock value in milliseconds.');
  }
  const parts = Object.fromEntries(OFFICE_DATE.formatToParts(now).map(({ type, value }) => [type, value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  if (!isCalendarDate(today)) throw new TypeError('Calendar operations require a supported calendar year.');
  return today;
}

module.exports = { isCalendarDate, officeToday };
