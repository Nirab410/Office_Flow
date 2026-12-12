const { isCalendarDate } = require('../lib/calendar-date');
const { storedTimeMicroseconds, formatStoredTime } = require('./calendar');

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const isId = value => Number.isInteger(value) && value > 0 && value <= 2147483647;

/** Public records preserve native time precision and nullable history after FK deletion. */
function toPublicBooking(record) {
  const start = storedTimeMicroseconds(record?.startTime);
  const end = storedTimeMicroseconds(record?.endTime);
  if (!record || !isId(record.id) || (record.roomId !== null && !isId(record.roomId))
    || (record.roomId === null ? record.roomName !== null : typeof record.roomName !== 'string' || !record.roomName.trim())
    || (record.bookedById === null ? record.bookedBy !== null
      : typeof record.bookedById !== 'string' || record.bookedById.length !== 36 || !UUID_PATTERN.test(record.bookedById)
        || typeof record.bookedBy !== 'string' || !record.bookedBy.trim())
    || !isCalendarDate(record.date) || start === null || end === null || end <= start
    || typeof record.purpose !== 'string' || ![null, 'scheduled', 'completed', 'cancelled'].includes(record.status)
    || (record.createdAt !== null && (!(record.createdAt instanceof Date)
      || !Number.isFinite(record.createdAt.getTime())))) throw new TypeError('Invalid booking record.');
  return { id: record.id, roomId: record.roomId, roomName: record.roomName,
    bookedById: record.bookedById, bookedBy: record.bookedBy, date: record.date,
    startTime: formatStoredTime(record.startTime), endTime: formatStoredTime(record.endTime), purpose: record.purpose,
    status: record.status, createdAt: record.createdAt === null ? null : record.createdAt.toISOString() };
}

module.exports = { toPublicBooking };
