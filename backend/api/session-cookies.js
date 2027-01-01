const { AppError, ERROR_CODES } = require('../lib/app-error');

const ACCESS_COOKIE = 'officeflow_access';
const REFRESH_COOKIE = 'officeflow_refresh';
const SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

function createSessionCookies({ secure = process.env.NODE_ENV === 'production', now = Date.now } = {}) {
  if (typeof secure !== 'boolean' || typeof now !== 'function') throw new TypeError('Invalid cookie configuration.');
  const options = { httpOnly: true, secure, sameSite: 'lax' };
  const accessOptions = { ...options, path: '/api' };
  const refreshOptions = { ...options, path: '/api/auth' };
  function set(res, session) {
    const remaining = session?.expiresAt * 1000 - now();
    if (session?.tokenType !== 'bearer' || !Number.isSafeInteger(session.expiresAt)
      || !Number.isFinite(remaining) || remaining <= 0
      || [session.accessToken, session.refreshToken].some(token => typeof token !== 'string'
        || !/^[A-Za-z0-9._~-]{1,3500}$/.test(token))) {
      throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Unable to establish your session. Please try again.');
    }
    // Validate both cookies before sending either one. No token enters JSON.
    res.cookie(ACCESS_COOKIE, session.accessToken, { ...accessOptions, maxAge: Math.min(remaining, SESSION_MAX_AGE) });
    res.cookie(REFRESH_COOKIE, session.refreshToken, { ...refreshOptions, maxAge: SESSION_MAX_AGE });
  }
  return {
    set,
    read(req) {
      return { accessToken: req.cookies?.[ACCESS_COOKIE], refreshToken: req.cookies?.[REFRESH_COOKIE] };
    },
    clear(res) {
      res.clearCookie(ACCESS_COOKIE, accessOptions);
      res.clearCookie(REFRESH_COOKIE, refreshOptions);
    },
  };
}

module.exports = { createSessionCookies, ACCESS_COOKIE, REFRESH_COOKIE };
