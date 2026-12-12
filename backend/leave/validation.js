const { AppError, ERROR_CODES } = require('../lib/app-error');
const { isCalendarDate, officeToday } = require('../lib/calendar-date');

const LABEL_CONTROLS = /[\u0000-\u001f\u007f-\u009f]/u;
const REASON_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const DECISIONS = new Map([['Approved', 'approved'], ['approved', 'approved'], ['Rejected', 'rejected'], ['rejected', 'rejected']]);
const STATUSES = new Map([...DECISIONS, ['Pending', 'pending'], ['pending', 'pending'],
  ['Cancelled', 'cancelled'], ['cancelled', 'cancelled']]);
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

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

function validateLeaveListInput(input = {}) {
  requireObject(input);
  const fieldErrors = {};
  const all = value => value === undefined || value === '' || value === 'All';
  const status = all(input.status) ? null : STATUSES.get(input.status);
  if (status === undefined) fieldErrors.status = 'Choose a valid leave status filter.';
  const type = all(input.type) ? null : readText(input.type, 'type', 80, LABEL_CONTROLS, fieldErrors);
  const employeeUserId = all(input.employeeUserId) ? null
    : typeof input.employeeUserId === 'string' ? input.employeeUserId.toLowerCase() : '';
  if (employeeUserId !== null && (employeeUserId.length !== 36 || !UUID_PATTERN.test(employeeUserId))) {
    fieldErrors.employeeUserId = 'Choose a valid employee filter.';
  }
  let beforeId = null;
  if (input.beforeId !== undefined) {
    try { beforeId = validateLeaveRequestId(input.beforeId); }
    catch (error) {
      if (!(error instanceof AppError)) throw error;
      fieldErrors.beforeId = 'Enter a valid leave request ID for the next page.';
    }
  }
  const rawLimit = input.limit === undefined ? 20 : input.limit;
  const limit = typeof rawLimit === 'string' && rawLimit.length <= 3 ? Number(rawLimit) : rawLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100
    || (typeof rawLimit === 'string' && String(limit) !== rawLimit)) {
    fieldErrors.limit = 'Choose a page size from 1 to 100.';
  }
  failIfInvalid(fieldErrors);
  return { status, type, employeeUserId, beforeId, limit };
}

function validateLeaveBalanceInput(input = {}, { now = Date.now() } = {}) {
  requireObject(input);
  const rawYear = input.year === undefined ? Number(officeToday(now).slice(0, 4)) : input.year;
  const year = typeof rawYear === 'string' && rawYear.length <= 4 ? Number(rawYear) : rawYear;
  failIfInvalid(Number.isInteger(year) && year >= 1 && year <= 9999
    && (typeof rawYear !== 'string' || String(year) === rawYear)
    ? {} : { year: 'Enter a calendar year from 1 to 9999.' });
  // A balance query always uses the verified actor; owner fields are deliberately excluded.
  return { year };
}

module.exports = { validateLeaveApplicationInput, validateLeaveReviewInput, validateLeaveRequestId,
  validateLeaveListInput, validateLeaveBalanceInput };
