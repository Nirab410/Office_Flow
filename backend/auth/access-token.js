const { AppError, ERROR_CODES } = require('../lib/app-error');

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const TOKEN_PATTERN = /^[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+$/i;

function unauthenticated() {
  return new AppError(ERROR_CODES.UNAUTHENTICATED, 'Your session is missing, invalid, or expired. Please sign in again.');
}

/** Parsing is NOT signature verification. Supabase getUser must validate this exact token before its claims are used. */
function readUnverifiedAccessClaims(token, now) {
  if (typeof token !== 'string' || token.length > 16384 || !TOKEN_PATTERN.test(token)) throw unauthenticated();
  let claims;
  try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); }
  catch { throw unauthenticated(); }
  const currentSeconds = Math.floor(now / 1000);
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)
    || typeof claims.sub !== 'string' || !UUID_PATTERN.test(claims.sub)
    || typeof claims.session_id !== 'string' || !UUID_PATTERN.test(claims.session_id)
    || !Number.isSafeInteger(claims.exp) || !Number.isSafeInteger(currentSeconds) || claims.exp <= currentSeconds) {
    throw unauthenticated();
  }
  return { userId: claims.sub, sessionId: claims.session_id, expiresAt: claims.exp };
}

module.exports = { readUnverifiedAccessClaims, unauthenticated };
