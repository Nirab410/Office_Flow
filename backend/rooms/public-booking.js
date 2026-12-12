const { isCalendarDate } = require('../lib/calendar-date');
const { isBookingTime } = require('./calendar');

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const isId = value => Number.isInteger(value) && value > 0 && value <= 2147483647;

/** Creation DTO for canonical minute-resolution bookings; internal/provider fields are excluded. */
function toPublicBooking(record) {
  if (!record || !isId(record.id) || !isId(record.roomId)
    || typeof record.roomName !== 'string' || !record.roomName.trim()
    || typeof record.bookedById !== 'string' || record.bookedById.length !== 36 || !UUID_PATTERN.test(record.bookedById)
    || typeof record.bookedBy !== 'string' || !record.bookedBy.trim()
    || !isCalendarDate(record.date) || !isBookingTime(record.startTime) || !isBookingTime(record.endTime)
    || record.endTime <= record.startTime || typeof record.purpose !== 'string' || !record.purpose.trim()
    || record.status !== 'scheduled' || !(record.createdAt instanceof Date)
    || !Number.isFinite(record.createdAt.getTime())) throw new TypeError('Invalid created booking.');
  return { id: record.id, roomId: record.roomId, roomName: record.roomName,
    bookedById: record.bookedById, bookedBy: record.bookedBy, date: record.date,
    startTime: record.startTime, endTime: record.endTime, purpose: record.purpose,
    status: record.status, createdAt: record.createdAt.toISOString() };
}

module.exports = { toPublicBooking };
