const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { AppError, ERROR_CODES } = require('../lib/app-error');
const { requireBrowserJson, LOCAL_FRONTEND_ORIGINS } = require('./browser-requests');

function createRegistrationRouter({ registration, allowedOrigins = LOCAL_FRONTEND_ORIGINS,
  limit = 10, windowMs = 15 * 60 * 1000 } = {}) {
  if (!registration || typeof registration.register !== 'function') {
    throw new TypeError('The registration router requires a registration service.');
  }
  const browserJson = requireBrowserJson(allowedOrigins);
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowMs) || windowMs < 1) {
    throw new TypeError('Registration rate limits must be positive integers.');
  }

  const limiter = rateLimit({
    limit, windowMs, standardHeaders: true, legacyHeaders: false,
    handler(_req, _res, next) {
      next(new AppError(ERROR_CODES.RATE_LIMITED, 'Too many registration attempts. Please try again later.'));
    },
  });
  const router = express.Router();
  router.post('/auth/register', browserJson, limiter, async (req, res) => {
    const result = await registration.register(req.body);
    if (typeof result?.message !== 'string' || !result.message.trim()) {
      throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Registration is temporarily unavailable. Please try again later.');
    }
    // Never serialize provider records, credentials, or signup session tokens.
    res.status(202).json({ message: result.message });
  });
  return router;
}

module.exports = { createRegistrationRouter };
