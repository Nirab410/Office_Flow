const { AppError, ERROR_CODES } = require('../lib/app-error');

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const PRIORITIES = new Map([
  ['low', 'low'], ['Low', 'low'], ['medium', 'medium'], ['Medium', 'medium'],
  ['high', 'high'], ['High', 'high'], ['urgent', 'urgent'], ['Urgent', 'urgent'],
]);
const STATUSES = new Map([
  ['pending', 'pending'], ['To Do', 'pending'], ['in_progress', 'in_progress'], ['In Progress', 'in_progress'],
  ['completed', 'completed'], ['Completed', 'completed'], ['cancelled', 'cancelled'], ['Cancelled', 'cancelled'],
]);
const TITLE_CONTROLS = /[\u0000-\u001f\u007f-\u009f]/u;
const DESCRIPTION_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const OFFICE_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
});

function requireObject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Task details must be an object.');
  }
}

function failIfInvalid(fieldErrors) {
  if (Object.keys(fieldErrors).length) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the task details.', fieldErrors);
  }
}

function readText(value, field, limit, controls, fieldErrors) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > limit * 2 || !text.isWellFormed()
    || controls.test(text) || Array.from(text).length > limit) {
    fieldErrors[field] = `Enter ${field === 'title' ? 'a title' : 'a description'} of at most ${limit} characters.`;
  }
  return text;
}

/** Calendar validation avoids JavaScript silently rolling February 30 into March. */
function isCalendarDate(value) {
  if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

function officeToday(now) {
  if (typeof now !== 'number' || !Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) {
    throw new TypeError('Task validation requires a valid clock value in milliseconds.');
  }
  const parts = Object.fromEntries(OFFICE_DATE.formatToParts(now).map(({ type, value }) => [type, value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  if (!isCalendarDate(today)) throw new TypeError('Task validation requires a supported calendar year.');
  return today;
}

/** existingDueDate must come from the stored task, never from a request body. */
function validateTaskInput(input, { now = Date.now(), existingDueDate } = {}) {
  requireObject(input);
  const today = officeToday(now);
  const fieldErrors = {};
  const title = readText(input.title, 'title', 200, TITLE_CONTROLS, fieldErrors);
  const description = readText(input.description, 'description', 5000, DESCRIPTION_CONTROLS, fieldErrors);
  const assigneeId = typeof input.assigneeId === 'string' ? input.assigneeId.toLowerCase() : '';
  if (assigneeId.length !== 36 || !UUID_PATTERN.test(assigneeId)) fieldErrors.assigneeId = 'Select a valid team member.';
  const priority = PRIORITIES.get(input.priority === undefined ? 'medium' : input.priority);
  if (!priority) fieldErrors.priority = 'Choose Low, Medium, High or Urgent priority.';
  const dueDate = input.dueDate;
  if (!isCalendarDate(dueDate)) fieldErrors.dueDate = 'Enter a valid due date in YYYY-MM-DD format.';
  else if (dueDate < today && dueDate !== existingDueDate) fieldErrors.dueDate = 'Due date cannot be in the past.';
  failIfInvalid(fieldErrors);

  // Identity, status, start date, audit fields and display names are server-owned.
  return { title, description, assigneeId, priority, dueDate };
}

function validateTaskStatusInput(input) {
  requireObject(input);
  const status = STATUSES.get(input.status);
  failIfInvalid(status ? {} : { status: 'Choose To Do, In Progress, Completed or Cancelled status.' });
  return { status };
}

/** Task IDs are PostgreSQL int4 IDs; assignee/user IDs are UUIDs. */
function validateTaskId(value) {
  const id = typeof value === 'string' && value.length <= 10 ? Number(value) : value;
  failIfInvalid(Number.isInteger(id) && id > 0 && id <= 2147483647
    && (typeof value !== 'string' || String(id) === value)
    ? {} : { taskId: 'Enter a valid task ID.' });
  return id;
}

module.exports = { validateTaskInput, validateTaskStatusInput, validateTaskId };
