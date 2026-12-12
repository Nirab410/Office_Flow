const { inclusiveDays, splitDaysByYear } = require('./calendar');
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const isUserId = value => typeof value === 'string' && value.length === 36 && UUID_PATTERN.test(value);

/** Public counts are calculated from stored dates, never from submitted day totals. */
function toPublicLeave(record) {
  if (!record || !Number.isInteger(record.id) || record.id < 1 || record.id > 2147483647
    || !isUserId(record.employeeUserId) || typeof record.employeeName !== 'string' || !record.employeeName.trim()
    || typeof record.type !== 'string' || !record.type.trim() || typeof record.reason !== 'string'
    || !['pending', 'approved', 'rejected', 'cancelled'].includes(record.status)
    || (record.reviewedBy !== null && !isUserId(record.reviewedBy))
    || (record.reviewedAt !== null && (!(record.reviewedAt instanceof Date)
      || !Number.isFinite(record.reviewedAt.getTime())))) throw new TypeError('Invalid leave record.');
  return {
    id: record.id,
    employeeUserId: record.employeeUserId,
    employeeName: record.employeeName,
    type: record.type,
    startDate: record.startDate,
    endDate: record.endDate,
    reason: record.reason,
    status: record.status,
    reviewedBy: record.reviewedBy,
    reviewedAt: record.reviewedAt instanceof Date ? record.reviewedAt.toISOString() : record.reviewedAt,
    days: inclusiveDays(record.startDate, record.endDate),
    daysByYear: splitDaysByYear(record.startDate, record.endDate),
  };
}

module.exports = { toPublicLeave };
