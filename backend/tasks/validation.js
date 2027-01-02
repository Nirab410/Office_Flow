const { AppError, ERROR_CODES } = require('../lib/app-error');
const { isCalendarDate, officeToday } = require('../lib/calendar-date');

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

function readTaskFields(input, fieldErrors) {
  const title = readText(input.title, 'title', 200, TITLE_CONTROLS, fieldErrors);
  const description = readText(input.description, 'description', 5000, DESCRIPTION_CONTROLS, fieldErrors);
  const assigneeId = typeof input.assigneeId === 'string' ? input.assigneeId.toLowerCase() : '';
  if (assigneeId.length !== 36 || !UUID_PATTERN.test(assigneeId)) fieldErrors.assigneeId = 'Select a valid team member.';
  const priority = PRIORITIES.get(input.priority === undefined ? 'medium' : input.priority);
  if (!priority) fieldErrors.priority = 'Choose Low, Medium, High or Urgent priority.';
  const dueDate = input.dueDate;
  if (!isCalendarDate(dueDate)) fieldErrors.dueDate = 'Enter a valid due date in YYYY-MM-DD format.';
  return { title, description, assigneeId, priority, dueDate };
}

/** existingDueDate must come from the stored task, never from a request body. */
function validateTaskInput(input, { now = Date.now(), existingDueDate } = {}) {
  requireObject(input);
  const today = officeToday(now);
  const fieldErrors = {};
  const values = readTaskFields(input, fieldErrors);
  if (!fieldErrors.dueDate && values.dueDate < today && values.dueDate !== existingDueDate) {
    fieldErrors.dueDate = 'Due date cannot be in the past.';
  }
  failIfInvalid(fieldErrors);
  // Identity, status, start date, audit fields and display names are server-owned.
  return values;
}

/** Prevalidate editing; the service must recheck dates against the locked stored task. */
function validateTaskEditInput(input) {
  requireObject(input);
  const fieldErrors = {};
  const values = readTaskFields(input, fieldErrors);
  if (input.replaceAssigneeId !== undefined) {
    const id = typeof input.replaceAssigneeId === 'string' ? input.replaceAssigneeId.toLowerCase() : '';
    if (id.length !== 36 || !UUID_PATTERN.test(id)) {
      fieldErrors.replaceAssigneeId = 'Choose a valid existing assignee to replace.';
    }
    values.replaceAssigneeId = id;
  }
  failIfInvalid(fieldErrors);
  return values;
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

function validateTaskListInput(input = {}) {
  requireObject(input);
  const fieldErrors = {};
  const search = typeof input.search === 'string' ? input.search.trim() : '';
  if (input.search !== undefined && (typeof input.search !== 'string' || search.length > 400
    || !search.isWellFormed() || TITLE_CONTROLS.test(search) || Array.from(search).length > 200)) {
    fieldErrors.search = 'Enter search text of at most 200 characters.';
  }
  const all = value => value === undefined || value === '' || value === 'All';
  const status = all(input.status) ? null : STATUSES.get(input.status);
  const priority = all(input.priority) ? null : PRIORITIES.get(input.priority);
  if (status === undefined) fieldErrors.status = 'Choose a valid status filter.';
  if (priority === undefined) fieldErrors.priority = 'Choose a valid priority filter.';
  const assigneeId = all(input.assigneeId) ? null
    : typeof input.assigneeId === 'string' ? input.assigneeId.toLowerCase() : '';
  if (assigneeId !== null && (assigneeId.length !== 36 || !UUID_PATTERN.test(assigneeId))) {
    fieldErrors.assigneeId = 'Choose a valid team member filter.';
  }
  let beforeId = null;
  if (input.beforeId !== undefined) {
    try { beforeId = validateTaskId(input.beforeId); }
    catch (error) {
      if (!(error instanceof AppError)) throw error;
      fieldErrors.beforeId = 'Enter a valid task ID for the next page.';
    }
  }
  const rawLimit = input.limit === undefined ? 20 : input.limit;
  const limit = typeof rawLimit === 'string' && rawLimit.length <= 3 ? Number(rawLimit) : rawLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100
    || (typeof rawLimit === 'string' && String(limit) !== rawLimit)) {
    fieldErrors.limit = 'Choose a page size from 1 to 100.';
  }
  failIfInvalid(fieldErrors);
  return { search, status, priority, assigneeId, beforeId, limit };
}

function validateTaskAssigneeListInput(input = {}) {
  requireObject(input);
  const fieldErrors = {};
  let search;
  let limit;
  try {
    ({ search, limit } = validateTaskListInput({ search: input.search, limit: input.limit === undefined ? 50 : input.limit }));
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== ERROR_CODES.VALIDATION_ERROR) throw error;
    Object.assign(fieldErrors, error.fieldErrors);
  }
  let afterId = null;
  if (input.afterId !== undefined) {
    afterId = typeof input.afterId === 'string' ? input.afterId.toLowerCase() : '';
    if (afterId.length !== 36 || !UUID_PATTERN.test(afterId)) fieldErrors.afterId = 'Enter a valid team member cursor.';
  }
  failIfInvalid(fieldErrors);
  return { search, limit, afterId };
}

module.exports = { validateTaskInput, validateTaskEditInput, validateTaskStatusInput, validateTaskId, validateTaskListInput, validateTaskAssigneeListInput };
