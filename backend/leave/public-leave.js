const { inclusiveDays, splitDaysByYear } = require('./calendar');

/** Public counts are calculated from stored dates, never from submitted day totals. */
function toPublicLeave(record) {
  if (!record || !Number.isInteger(record.id) || record.id < 1) throw new TypeError('Invalid leave record.');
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
