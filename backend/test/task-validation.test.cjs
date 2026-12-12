const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateTaskInput, validateTaskEditInput, validateTaskStatusInput, validateTaskId, validateTaskListInput } = require('../tasks/validation');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const NOW = Date.parse('2026-12-12T12:00:00Z');
const input = { title: 'Monthly report', description: 'Prepare the office report.', assigneeId: ID, priority: 'Medium', dueDate: '2026-12-13' };
const validate = (values, options = {}) => validateTaskInput(values, { now: NOW, ...options });
const invalidField = field => error => error instanceof AppError && error.code === ERROR_CODES.VALIDATION_ERROR
  && Object.hasOwn(error.fieldErrors, field);

test('task values are normalized and caller-supplied ownership, status and audit fields are excluded', () => {
  assert.deepEqual(validate({ ...input, title: '  Monthly report  ', description: '  First line\nSecond line\t✓  ',
    assigneeId: ID.toUpperCase(), id: 99, createdBy: 'someone else', status: 'completed', role: 'admin',
    active: true, assigneeName: 'Forged name', startDate: '2020-01-01', existingDueDate: '2020-01-02',
  }), { title: 'Monthly report', description: 'First line\nSecond line\t✓', assigneeId: ID, priority: 'medium', dueDate: '2026-12-13' });
});

test('all invalid task fields are reported together without including the submitted payload', () => {
  assert.throws(() => validate({ title: ' ', description: '', assigneeId: 'forged', priority: 'Super secret invalid value', dueDate: 'tomorrow' }), error => {
    assert.equal(error.code, ERROR_CODES.VALIDATION_ERROR);
    assert.deepEqual(Object.keys(error.fieldErrors).sort(), ['assigneeId', 'description', 'dueDate', 'priority', 'title']);
    assert.equal(JSON.stringify(error).includes('Super secret invalid value'), false);
    return true;
  });
});

test('non-object task and status requests are rejected safely', () => {
  for (const value of [undefined, null, '', 42, []]) {
    for (const validator of [validate, validateTaskStatusInput]) {
      assert.throws(() => validator(value), error => error instanceof AppError && error.code === ERROR_CODES.VALIDATION_ERROR);
    }
  }
});

test('title length matches the database limit and descriptions have an explicit application limit', () => {
  assert.equal(validate({ ...input, title: '🙂'.repeat(200), description: 'ক'.repeat(5000) }).title, '🙂'.repeat(200));
  for (const title of ['a'.repeat(201), '🙂'.repeat(201), 'Bad\u0000title', 'Bad\ntitle', 'Bad\u0085title', 'Bad\ud800title', 42]) {
    assert.throws(() => validate({ ...input, title }), invalidField('title'));
  }
  for (const description of ['a'.repeat(5001), '🙂'.repeat(5001), 'Bad\u0000text', 'Bad\u001btext', 'Bad\ud800text', null]) {
    assert.throws(() => validate({ ...input, description }), invalidField('description'));
  }
});

test('priority accepts screen labels and database values, with medium as the default', () => {
  for (const [label, value] of [['Low', 'low'], ['Medium', 'medium'], ['High', 'high'], ['Urgent', 'urgent']]) {
    assert.equal(validate({ ...input, priority: label }).priority, value);
    assert.equal(validate({ ...input, priority: value }).priority, value);
  }
  assert.equal(validate({ ...input, priority: undefined }).priority, 'medium');
  for (const priority of [null, '', 'HIGH', 'toString', {}, 1]) {
    assert.throws(() => validate({ ...input, priority }), invalidField('priority'));
  }
});

test('assignees use strict user UUIDs rather than demo IDs or employee row numbers', () => {
  for (const assigneeId of ['employee-1', 1, '1', null, `${ID}\n`, ` ${ID}`, 'x'.repeat(36)]) {
    assert.throws(() => validate({ ...input, assigneeId }), invalidField('assigneeId'));
  }
});

test('due dates must be real calendar dates with exact formatting', () => {
  for (const dueDate of ['2027-02-29', '2100-02-29', '2026-04-31', '2026-13-01', '2026-00-12',
    '2026-12-00', '2026-12-32', '0000-01-01', '2026-1-1', '2026-12-13\n', '2026-12-13T00:00:00Z', null]) {
    assert.throws(() => validate({ ...input, dueDate }), invalidField('dueDate'));
  }
  for (const dueDate of ['2028-02-29', '2400-02-29', '2026-12-12']) {
    assert.equal(validate({ ...input, dueDate }).dueDate, dueDate);
  }
});

test('the office calendar uses Dhaka midnight, independently of the server timezone', () => {
  assert.equal(validate({ ...input, dueDate: '2026-12-12' }, { now: Date.parse('2026-12-12T17:59:59Z') }).dueDate, '2026-12-12');
  assert.throws(() => validate({ ...input, dueDate: '2026-12-12' }, { now: Date.parse('2026-12-12T18:00:00Z') }), invalidField('dueDate'));
});

test('an overdue date may be kept during editing but cannot be introduced or changed to another past date', () => {
  assert.equal(validate({ ...input, dueDate: '2026-11-01' }, { existingDueDate: '2026-11-01' }).dueDate, '2026-11-01');
  assert.throws(() => validate({ ...input, dueDate: '2026-11-02' }, { existingDueDate: '2026-11-01' }), invalidField('dueDate'));
  assert.throws(() => validate({ ...input, dueDate: '2026-11-01', existingDueDate: '2026-11-01' }), invalidField('dueDate'));
});

test('status changes normalize screen labels and exclude unrelated task changes', () => {
  for (const [label, status] of [['To Do', 'pending'], ['In Progress', 'in_progress'], ['Completed', 'completed'], ['Cancelled', 'cancelled']]) {
    assert.deepEqual(validateTaskStatusInput({ status: label, assigneeId: ID, role: 'admin', title: 'Forged edit' }), { status });
    assert.deepEqual(validateTaskStatusInput({ status }), { status });
  }
  for (const status of [undefined, null, 'Done', 'toString', {}, 1]) {
    assert.throws(() => validateTaskStatusInput({ status }), invalidField('status'));
  }
});

test('task IDs accept positive PostgreSQL integer IDs and canonical route strings only', () => {
  for (const id of [1, '1', 2147483647, '2147483647']) assert.equal(validateTaskId(id), Number(id));
  for (const id of [undefined, null, true, [], {}, 0, -1, 1.5, 2147483648, '01', '1e0', '0x10', '+1', '1 ', '1\n', ID, 'task-1']) {
    assert.throws(() => validateTaskId(id), invalidField('taskId'));
  }
});

test('list filters have bounded defaults and exclude caller-supplied visibility/identity fields', () => {
  assert.deepEqual(validateTaskListInput(), { search: '', status: null, priority: null, assigneeId: null, beforeId: null, limit: 20 });
  assert.deepEqual(validateTaskListInput({ search: '  Report  ', status: 'In Progress', priority: 'High',
    assigneeId: ID.toUpperCase(), beforeId: '42', limit: '100', role: 'admin', scope: { assigneeUserId: null }, userId: ID,
  }), { search: 'Report', status: 'in_progress', priority: 'high', assigneeId: ID, beforeId: 42, limit: 100 });
  assert.deepEqual(validateTaskListInput({ status: 'All', priority: '', assigneeId: 'All' }),
    { search: '', status: null, priority: null, assigneeId: null, beforeId: null, limit: 20 });
});

test('invalid list filters are reported together with safe field errors', () => {
  assert.throws(() => validateTaskListInput({ search: 'x'.repeat(201), status: 'Done', priority: 'toString',
    assigneeId: 'employee-1', beforeId: '01', limit: '101',
  }), error => {
    assert.equal(error.code, ERROR_CODES.VALIDATION_ERROR);
    assert.deepEqual(Object.keys(error.fieldErrors).sort(), ['assigneeId', 'beforeId', 'limit', 'priority', 'search', 'status']);
    return true;
  });
});

test('list limits cannot request unbounded pages or alternate numeric formats', () => {
  for (const limit of [0, -1, 101, 1.5, null, [], '01', '+1', '1e1', '1 ', '1\n', '1000']) {
    assert.throws(() => validateTaskListInput({ limit }), invalidField('limit'));
  }
  for (const beforeId of [null, '', '0', '-1', '1\n', '2147483648']) {
    assert.throws(() => validateTaskListInput({ beforeId }), invalidField('beforeId'));
  }
});

test('search text is bounded Unicode and remains literal instead of being interpreted as SQL', () => {
  assert.equal(validateTaskListInput({ search: '🙂'.repeat(200) }).search, '🙂'.repeat(200));
  assert.equal(validateTaskListInput({ search: "100%_draft' OR true --" }).search, "100%_draft' OR true --");
  for (const search of [42, null, [], 'bad\u0000value', 'bad\ud800value', '🙂'.repeat(201)]) {
    assert.throws(() => validateTaskListInput({ search }), invalidField('search'));
  }
});

test('edit prevalidation accepts a real overdue date but final validation requires the stored overdue date', () => {
  const form = validateTaskEditInput({ ...input, dueDate: '2026-11-01', existingDueDate: '2026-11-01', status: 'completed' });
  assert.equal(Object.hasOwn(form, 'existingDueDate'), false);
  assert.equal(Object.hasOwn(form, 'status'), false);
  assert.throws(() => validate(form), invalidField('dueDate'));
  assert.equal(validate(form, { existingDueDate: '2026-11-01' }).dueDate, '2026-11-01');
  assert.throws(() => validateTaskEditInput({ ...input, dueDate: '2026-02-30' }), invalidField('dueDate'));
});

test('an explicit replacement selects an existing assignee by strict user UUID', () => {
  assert.equal(validateTaskEditInput({ ...input, replaceAssigneeId: ID.toUpperCase() }).replaceAssigneeId, ID);
  assert.equal(Object.hasOwn(validateTaskEditInput(input), 'replaceAssigneeId'), false);
  for (const replaceAssigneeId of [null, 17, 'employee-1', `${ID}\n`]) {
    assert.throws(() => validateTaskEditInput({ ...input, replaceAssigneeId }), invalidField('replaceAssigneeId'));
  }
});
