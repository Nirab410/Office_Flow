const { AppError, ERROR_CODES } = require('../lib/app-error');

const LOCAL_FRONTEND_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/** JSON plus an explicit Origin allowlist protects cookie-authenticated writes. */
function requireBrowserJson(allowedOrigins = LOCAL_FRONTEND_ORIGINS) {
  if (!Array.isArray(allowedOrigins) || !allowedOrigins.length || allowedOrigins.some(origin => {
    try {
      const url = new URL(origin);
      return !['http:', 'https:'].includes(url.protocol) || url.origin !== origin || !!url.username || !!url.password;
    } catch { return true; }
  })) throw new TypeError('Configure explicit frontend origins for authentication.');
  const origins = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.get('Origin');
    if ((origin && !origins.has(origin)) || (!origin && req.get('Sec-Fetch-Site') === 'cross-site')) {
      throw new AppError(ERROR_CODES.FORBIDDEN, 'This website is not allowed to submit authentication requests.');
    }
    if (!req.is('application/json')) {
      return res.status(415).json({ error: {
        code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send authentication details as JSON.', fieldErrors: {},
      } });
    }
    next();
  };
}

module.exports = { requireBrowserJson, LOCAL_FRONTEND_ORIGINS };
