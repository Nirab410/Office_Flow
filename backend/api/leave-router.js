const express = require('express');
const { ACCESS_COOKIE } = require('./session-cookies');
const { AppError, ERROR_CODES } = require('../lib/app-error');
const { toPublicLeave } = require('../leave/public-leave');
const { rateLimit } = require('express-rate-limit');
const { requireBrowserJson, LOCAL_FRONTEND_ORIGINS } = require('./browser-requests');

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE,
    'Leave services are temporarily unavailable. Please try again later.', {}, { cause });
}

function publicLeave(leave) {
  let reviewedAt = null;
  if (leave?.reviewedAt !== null) {
    if (typeof leave?.reviewedAt !== 'string') throw new Error('Invalid review timestamp.');
    reviewedAt = new Date(leave.reviewedAt);
    if (!Number.isFinite(reviewedAt.getTime()) || reviewedAt.toISOString() !== leave.reviewedAt) throw new Error('Invalid review timestamp.');
  }
  return toPublicLeave({ ...leave, reviewedAt });
}

function publicLeaveResult(result) {
  try { return { leave: publicLeave(result?.leave) }; }
  catch (cause) { throw unavailable(cause); }
}

function publicLeavePage(result) {
  try {
    const { leaves, pagination } = result ?? {};
    if (!Array.isArray(leaves) || !Number.isInteger(pagination?.limit) || pagination.limit < 1 || pagination.limit > 100
      || leaves.length > pagination.limit || typeof pagination.hasMore !== 'boolean'
      || (pagination.hasMore ? leaves.length !== pagination.limit || pagination.nextBeforeId !== leaves.at(-1)?.id
        : pagination.nextBeforeId !== null)) throw new Error('Invalid leave page.');
    const page = leaves.map(publicLeave);
    if (page.some((leave, index) => index > 0 && leave.id >= page[index - 1].id)) throw new Error('Invalid leave order.');
    return { leaves: page, pagination: { limit: pagination.limit, hasMore: pagination.hasMore, nextBeforeId: pagination.nextBeforeId } };
  } catch (cause) { throw unavailable(cause); }
}

function publicBalanceSummary(result) {
  try {
    if (!result || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(result.employeeUserId)
      || !Number.isInteger(result.year) || result.year < 1 || result.year > 9999 || !Array.isArray(result.balances)) {
      throw new Error('Invalid balance summary.');
    }
    const amount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER / 100;
    const labels = new Set();
    const balances = result.balances.map(row => {
      if (typeof row?.type !== 'string' || !row.type.trim() || labels.has(row.type)
        || typeof row.quotaExempt !== 'boolean' || row.quotaExempt !== (row.type === 'Unpaid Leave')
        || !amount(row.usedDays) || (row.quotaExempt ? row.totalDays !== null || row.remainingDays !== null
          : !amount(row.totalDays) || !amount(row.remainingDays))) throw new Error('Invalid balance entry.');
      labels.add(row.type);
      return { type: row.type, quotaExempt: row.quotaExempt, totalDays: row.totalDays,
        usedDays: row.usedDays, remainingDays: row.remainingDays };
    });
    return { employeeUserId: result.employeeUserId, year: result.year, balances };
  } catch (cause) { throw unavailable(cause); }
}

function createLeaveRouter({ leaves, allowedOrigins = LOCAL_FRONTEND_ORIGINS, submitLimit = 30, reviewLimit = 60 } = {}) {
  if (!leaves || ['listLeaves', 'getMyLeaveBalances', 'submitLeave', 'reviewLeave'].some(method => typeof leaves[method] !== 'function')) {
    throw new TypeError('Leave listing, balance, submission and review services are required.');
  }
  if (!Number.isInteger(submitLimit) || submitLimit < 1) throw new TypeError('A positive leave submission limit is required.');
  if (!Number.isInteger(reviewLimit) || reviewLimit < 1) throw new TypeError('A positive leave review limit is required.');
  const browserJson = requireBrowserJson(allowedOrigins);
  const submitLimiter = rateLimit({ limit: submitLimit, windowMs: 15 * 60 * 1000, standardHeaders: true, legacyHeaders: false,
    handler(_req, _res, next) { next(new AppError(ERROR_CODES.RATE_LIMITED, 'Too many leave applications. Please try again later.')); },
  });
  const reviewLimiter = rateLimit({ limit: reviewLimit, windowMs: 15 * 60 * 1000, standardHeaders: true, legacyHeaders: false,
    handler(_req, _res, next) { next(new AppError(ERROR_CODES.RATE_LIMITED, 'Too many leave review attempts. Please try again later.')); },
  });
  const router = express.Router();
  router.get('/leaves/balances', async (req, res) => {
    res.json(publicBalanceSummary(await leaves.getMyLeaveBalances(req.cookies?.[ACCESS_COOKIE], req.query)));
  });
  router.get('/leaves', async (req, res) => {
    res.json(publicLeavePage(await leaves.listLeaves(req.cookies?.[ACCESS_COOKIE], req.query)));
  });
  router.post('/leaves', browserJson, submitLimiter, async (req, res) => {
    res.status(201).json(publicLeaveResult(await leaves.submitLeave(req.cookies?.[ACCESS_COOKIE], req.body)));
  });
  router.patch('/leaves/:leaveId/review', browserJson, reviewLimiter, async (req, res) => {
    res.json(publicLeaveResult(await leaves.reviewLeave(req.cookies?.[ACCESS_COOKIE], req.params.leaveId, req.body)));
  });
  return router;
}

module.exports = { createLeaveRouter };
