const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateLeaveApplicationInput, validateLeaveReviewInput, validateLeaveRequestId } = require('../leave/validation');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const NOW = Date.parse('2026-12-12T12:00:00Z');
const input = { type: 'Annual Leave', startDate: '2026-12-18', endDate: '2026-12-20', reason: 'Family visit' };
const validate = (value, options = {}) => validateLeaveApplicationInput(value, { now: NOW, ...options });
const invalidField = field => error => error instanceof AppError && error.code === ERROR_CODES.VALIDATION_ERROR
  && Object.hasOwn(error.fieldErrors, field);

test('application normalization returns only form fields and excludes supplied identity, review and balance data', () => {
  assert.deepEqual(validate({ ...input, type: ' Annual Leave ', reason: ' First line\nSecond line\t✓ ',
    employeeId: 17, employeeUserId: 'forged', status: 'approved', reviewedBy: 'forged', reviewedAt: 'now',
    days: 999, usedDays: 0, totalDays: 999, role: 'admin', id: 42,
  }), { type: 'Annual Leave', startDate: '2026-12-18', endDate: '2026-12-20', reason: 'First line\nSecond line\t✓' });
});

test('all invalid application fields are reported without echoing private reason text', () => {
  assert.throws(() => validate({ type: '', startDate: 'not-a-date', endDate: null, reason: 'PRIVATE REASON\u0000' }), error => {
    assert.equal(error.code, ERROR_CODES.VALIDATION_ERROR);
    assert.deepEqual(Object.keys(error.fieldErrors).sort(), ['endDate', 'reason', 'startDate', 'type']);
    assert.equal(JSON.stringify(error).includes('PRIVATE REASON'), false);
    return true;
  });
});

test('application and review require object payloads', () => {
  for (const value of [undefined, null, '', 42, []]) {
    for (const validator of [validate, validateLeaveReviewInput]) {
      assert.throws(() => validator(value), error => error instanceof AppError && error.code === ERROR_CODES.VALIDATION_ERROR);
    }
  }
});

test('leave labels match the schema length without hardcoding database type IDs or quotas', () => {
  assert.equal(validate({ ...input, type: '🙂'.repeat(80) }).type, '🙂'.repeat(80));
  assert.equal(validate({ ...input, type: 'Custom Leave' }).type, 'Custom Leave');
  for (const type of [null, 17, '', ' ', 'a'.repeat(81), 'Bad\ntype', 'Bad\ud800type']) {
    assert.throws(() => validate({ ...input, type }), invalidField('type'));
  }
});

test('reason length counts Unicode characters and rejects invalid/control data while preserving multiline text', () => {
  assert.equal(validate({ ...input, reason: '🙂'.repeat(5000) }).reason, '🙂'.repeat(5000));
  for (const reason of [null, 42, '', ' ', 'a'.repeat(5001), '🙂'.repeat(5001), 'bad\u0000text', 'bad\u001btext', 'bad\ud800text']) {
    assert.throws(() => validate({ ...input, reason }), invalidField('reason'));
  }
});

test('applications require real future-or-current dates and an ordered range', () => {
  assert.equal(validate({ ...input, startDate: '2026-12-12', endDate: '2026-12-12' }).startDate, '2026-12-12');
  assert.equal(validate({ ...input, startDate: '2028-02-29', endDate: '2028-03-01' }).startDate, '2028-02-29');
  assert.throws(() => validate({ ...input, startDate: '2026-12-11' }), invalidField('startDate'));
  assert.throws(() => validate({ ...input, endDate: '2026-12-17' }), invalidField('endDate'));
  for (const startDate of ['2027-02-29', '2026-12-18\n', '2026-12-18T00:00:00Z']) {
    assert.throws(() => validate({ ...input, startDate }), invalidField('startDate'));
  }
  assert.throws(() => validate({ ...input, startDate: '2026-12-12', endDate: '2026-12-12' },
    { now: Date.parse('2026-12-12T18:00:00Z') }), invalidField('startDate'));
});

test('review normalizes approval/rejection and ignores claimed reviewer or balance changes', () => {
  for (const [label, status] of [['Approved', 'approved'], ['approved', 'approved'], ['Rejected', 'rejected'], ['rejected', 'rejected']]) {
    assert.deepEqual(validateLeaveReviewInput({ status: label, reviewedBy: 'forged', employeeId: 17, usedDays: 0 }), { status });
  }
  for (const status of [undefined, null, 'Pending', 'Cancelled', 'cancelled', 'toString', {}, 1]) {
    assert.throws(() => validateLeaveReviewInput({ status }), invalidField('status'));
  }
});

test('leave IDs are bounded PostgreSQL integer IDs with canonical decimal route strings', () => {
  for (const value of [1, '1', 2147483647, '2147483647']) assert.equal(validateLeaveRequestId(value), Number(value));
  for (const value of [undefined, null, true, 0, -1, 1.5, 2147483648, [], {}, '01', '1e0', '+1', '1 ', '1\n', 'leave-1']) {
    assert.throws(() => validateLeaveRequestId(value), invalidField('leaveId'));
  }
});
