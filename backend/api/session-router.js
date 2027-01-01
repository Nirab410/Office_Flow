const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { requireBrowserJson, LOCAL_FRONTEND_ORIGINS } = require('./browser-requests');
const { createSessionCookies } = require('./session-cookies');
const { AppError, ERROR_CODES } = require('../lib/app-error');

function publicUser(result) {
  const user = result?.user;
  if (!user || typeof user.id !== 'string' || !user.id || typeof user.name !== 'string' || !user.name.trim()
    || typeof user.email !== 'string' || !user.email || user.active !== true
    || !['employee', 'manager', 'hr', 'admin'].includes(user.role)) {
    throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Unable to confirm your account. Please try again.');
  }
  return { id: user.id, name: user.name, email: user.email, role: user.role, active: true };
}

function createSessionRouter({ authentication, allowedOrigins = LOCAL_FRONTEND_ORIGINS,
  secureCookies, now = Date.now, loginLimit = 10 } = {}) {
  if (!authentication || ['login', 'verifySession', 'refreshSession', 'logout'].some(method =>
    typeof authentication[method] !== 'function')) throw new TypeError('Authentication services are required.');
  const browserJson = requireBrowserJson(allowedOrigins);
  const cookies = createSessionCookies({ secure: secureCookies, now });
  function limiter(limit) {
    return rateLimit({ limit, windowMs: 15 * 60 * 1000, standardHeaders: true, legacyHeaders: false,
      handler(_req, _res, next) {
        next(new AppError(ERROR_CODES.RATE_LIMITED, 'Too many authentication requests. Please try again later.'));
      },
    });
  }
  const router = express.Router();
  router.post('/auth/login', browserJson, limiter(loginLimit), async (req, res) => {
    const result = await authentication.login(req.body);
    const user = publicUser(result);
    cookies.set(res, result.session);
    res.json({ user });
  });
  router.get('/auth/me', async (req, res) => {
    const { accessToken } = cookies.read(req);
    const result = await authentication.verifySession(accessToken);
    res.json({ user: publicUser(result) });
  });
  router.post('/auth/refresh', browserJson, limiter(30), async (req, res) => {
    try {
      const result = await authentication.refreshSession(cookies.read(req).refreshToken);
      const user = publicUser(result);
      cookies.set(res, result.session);
      res.json({ user });
    } catch (error) {
      if (error instanceof AppError && [ERROR_CODES.UNAUTHENTICATED, ERROR_CODES.FORBIDDEN].includes(error.code)) {
        cookies.clear(res);
      }
      throw error;
    }
  });
  router.post('/auth/logout', browserJson, limiter(60), async (req, res) => {
    await authentication.logout(cookies.read(req));
    // Preserve cookies on a provider failure so the user can retry revocation.
    cookies.clear(res);
    res.json({ message: 'Signed out.' });
  });
  return router;
}

module.exports = { createSessionRouter };
