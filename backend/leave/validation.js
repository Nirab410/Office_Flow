const { AppError, ERROR_CODES } = require('../lib/app-error');
const { isCalendarDate, officeToday } = require('../lib/calendar-date');

const LABEL_CONTROLS = /[\u0000-\u001f\u007f-\u009f]/u;
const REASON_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const DECISIONS = new Map([['Approved', 'approved'], ['approved', 'approved'], ['Rejected', 'rejected'], ['rejected', 'rejected']]);

function requireObject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Leave details must be an object.');
  }
}

function failIfInvalid(fieldErrors) {
  if (Object.keys(fieldErrors).length) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the leave details.', fieldErrors);
  }
}

function readText(value, field, limit, controls, fieldErrors) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > limit * 2 || !text.isWellFormed()
    || controls.test(text) || Array.from(text).length > limit) {
    fieldErrors[field] = `Enter ${field === 'type' ? 'a leave type' : 'a reason'} of at most ${limit} characters.`;
  }
  return text;
}

/** Employee identity, status, review fields, quotas and computed day counts are server-owned. */
function validateLeaveApplicationInput(input, { now = Date.now() } = {}) {
  requireObject(input);
  const today = officeToday(now);
  const fieldErrors = {};
  // Existence and allowance are resolved from leave_types by the submission service.
  const type = readText(input.type, 'type', 80, LABEL_CONTROLS, fieldErrors);
  const reason = readText(input.reason, 'reason', 5000, REASON_CONTROLS, fieldErrors);
  const { startDate, endDate } = input;
  for (const [field, value] of [['startDate', startDate], ['endDate', endDate]]) {
    if (!isCalendarDate(value)) fieldErrors[field] = 'Enter a valid date in YYYY-MM-DD format.';
    else if (value < today) fieldErrors[field] = 'Leave dates cannot be in the past.';
  }
  if (isCalendarDate(startDate) && isCalendarDate(endDate) && endDate < startDate) {
    fieldErrors.endDate = 'End date cannot be before start date.';
  }
  failIfInvalid(fieldErrors);
  return { type, startDate, endDate, reason };
}

/** Review accepts only an approval/rejection decision; cancellation is a separate workflow. */
function validateLeaveReviewInput(input) {
  requireObject(input);
  const status = DECISIONS.get(input.status);
  failIfInvalid(status ? {} : { status: 'Choose Approved or Rejected.' });
  return { status };
}

function validateLeaveRequestId(value) {
  const id = typeof value === 'string' && value.length <= 10 ? Number(value) : value;
  failIfInvalid(Number.isInteger(id) && id > 0 && id <= 2147483647
    && (typeof value !== 'string' || String(id) === value) ? {} : { leaveId: 'Enter a valid leave request ID.' });
  return id;
}

module.exports = { validateLeaveApplicationInput, validateLeaveReviewInput, validateLeaveRequestId };
