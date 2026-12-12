const { AppError, ERROR_CODES } = require('../lib/app-error');
const { isCalendarDate } = require('../lib/calendar-date');
const { isBookingTime, officeDateTime } = require('./calendar');
const { decodeBookingCursor } = require('./booking-cursor');

const LABEL_CONTROLS = /[\u0000-\u001f\u007f-\u009f]/u;
const TEXT_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const ROOM_STATUSES = new Map([['Available', 'available'], ['available', 'available'],
  ['Maintenance', 'maintenance'], ['maintenance', 'maintenance']]);

function requireObject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Room or booking details must be an object.');
  }
}

function failIfInvalid(fieldErrors) {
  if (Object.keys(fieldErrors).length) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the room or booking details.', fieldErrors);
  }
}

function readText(value, field, limit, controls, fieldErrors, { optional = false } = {}) {
  const source = optional && value === undefined ? '' : value;
  const text = typeof source === 'string' ? source.trim() : '';
  if (typeof source !== 'string' || (!optional && !text) || text.length > limit * 2
    || !text.isWellFormed() || controls.test(text) || Array.from(text).length > limit) {
    fieldErrors[field] = `Enter ${field} of at most ${limit} characters.`;
  }
  return text;
}

function positiveInteger(value) {
  const number = typeof value === 'string' && value.length <= 10 ? Number(value) : value;
  return Number.isInteger(number) && number > 0 && number <= 2147483647
    && (typeof value !== 'string' || String(number) === value) ? number : null;
}

function validateRoomId(value) {
  const id = positiveInteger(value);
  failIfInvalid(id === null ? { roomId: 'Select a valid room.' } : {});
  return id;
}

function validateBookingId(value) {
  const id = positiveInteger(value);
  failIfInvalid(id === null ? { bookingId: 'Enter a valid booking ID.' } : {});
  return id;
}

/** Organizer, status, room availability and audit fields must come from the server/database. */
function validateBookingInput(input, { now = Date.now() } = {}) {
  requireObject(input);
  const current = officeDateTime(now);
  const fieldErrors = {};
  const roomId = positiveInteger(input.roomId);
  if (roomId === null) fieldErrors.roomId = 'Select a valid room.';
  const { date, startTime, endTime } = input;
  if (!isCalendarDate(date)) fieldErrors.date = 'Enter a valid date in YYYY-MM-DD format.';
  else if (date < current.date) fieldErrors.date = 'Booking date cannot be in the past.';
  if (!isBookingTime(startTime)) fieldErrors.startTime = 'Enter a valid start time in HH:mm format.';
  else if (date === current.date && startTime <= current.time) fieldErrors.startTime = 'Start time must be in the future.';
  if (!isBookingTime(endTime)) fieldErrors.endTime = 'Enter a valid end time in HH:mm format.';
  else if (isBookingTime(startTime) && endTime <= startTime) fieldErrors.endTime = 'End time must be after start time.';
  const purpose = readText(input.purpose, 'purpose', 200, LABEL_CONTROLS, fieldErrors);
  failIfInvalid(fieldErrors);
  return { roomId, date, startTime, endTime, purpose };
}

/** Map name -> room_name and amenities -> description only inside the repository. */
function validateRoomInput(input) {
  requireObject(input);
  const fieldErrors = {};
  const name = readText(input.name, 'name', 100, LABEL_CONTROLS, fieldErrors);
  const location = readText(input.location, 'location', 200, LABEL_CONTROLS, fieldErrors);
  const amenities = readText(input.amenities, 'amenities', 5000, TEXT_CONTROLS, fieldErrors, { optional: true });
  const capacity = positiveInteger(input.capacity);
  if (capacity === null) fieldErrors.capacity = 'Capacity must be a positive whole number up to 2147483647.';
  const status = ROOM_STATUSES.get(input.status);
  if (!status) fieldErrors.status = 'Choose Available or Maintenance.';
  failIfInvalid(fieldErrors);
  return { name, location, capacity, amenities, status };
}

function validateBookingListInput(input = {}) {
  requireObject(input);
  const fieldErrors = {};
  const periods = new Map([['Upcoming', 'upcoming'], ['upcoming', 'upcoming'], ['Past', 'past'], ['past', 'past'],
    ['All', null], ['all', null]]);
  const period = periods.get(input.period === undefined ? 'upcoming' : input.period);
  if (period === undefined) fieldErrors.period = 'Choose Upcoming, Past or All.';
  const statuses = new Map([['Scheduled', 'scheduled'], ['scheduled', 'scheduled'], ['Completed', 'completed'],
    ['completed', 'completed'], ['Cancelled', 'cancelled'], ['cancelled', 'cancelled']]);
  const status = input.status === undefined || input.status === '' || input.status === 'All' ? null : statuses.get(input.status);
  if (status === undefined) fieldErrors.status = 'Choose a valid booking status.';
  const roomId = input.roomId === undefined || input.roomId === '' || input.roomId === 'All' ? null : positiveInteger(input.roomId);
  if (roomId === null && ![undefined, '', 'All'].includes(input.roomId)) fieldErrors.roomId = 'Choose a valid room filter.';
  const rawLimit = input.limit === undefined ? 20 : input.limit;
  const limit = typeof rawLimit === 'string' && rawLimit.length <= 3 ? Number(rawLimit) : rawLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100
    || (typeof rawLimit === 'string' && String(limit) !== rawLimit)) fieldErrors.limit = 'Choose a page size from 1 to 100.';
  let cursor = null;
  if (input.cursor !== undefined) {
    try { cursor = decodeBookingCursor(input.cursor); }
    catch { fieldErrors.cursor = 'Enter a valid booking page cursor.'; }
  }
  failIfInvalid(fieldErrors);
  return { period, status, roomId, limit, cursor };
}

function validateRoomListInput(input = {}) {
  requireObject(input);
  const fieldErrors = {};
  const status = [undefined, '', 'All'].includes(input.status) ? null : ROOM_STATUSES.get(input.status);
  if (status === undefined) fieldErrors.status = 'Choose Available, Maintenance or All.';
  const afterId = input.afterId === undefined ? null : positiveInteger(input.afterId);
  if (afterId === null && input.afterId !== undefined) fieldErrors.afterId = 'Enter a valid room ID for the next page.';
  const rawLimit = input.limit === undefined ? 20 : input.limit;
  const limit = typeof rawLimit === 'string' && rawLimit.length <= 3 ? Number(rawLimit) : rawLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100
    || (typeof rawLimit === 'string' && String(limit) !== rawLimit)) fieldErrors.limit = 'Choose a page size from 1 to 100.';
  failIfInvalid(fieldErrors);
  return { status, afterId, limit };
}

module.exports = { validateBookingInput, validateBookingId, validateRoomInput, validateRoomId, validateBookingListInput, validateRoomListInput };
