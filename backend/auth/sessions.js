const { AppError, ERROR_CODES } = require('../lib/app-error');
const { readUnverifiedAccessClaims, unauthenticated } = require('./access-token');
const { toPublicUser } = require('./public-user');
const { withPrivateSession } = require('./session-result');

const INVALID_AUTH_CODES = new Set(['bad_jwt', 'no_authorization', 'user_not_found', 'user_banned',
  'session_not_found', 'session_expired', 'refresh_token_not_found', 'refresh_token_already_used',
  'invalid_grant', 'unexpected_audience']);

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE,
    'Session services are temporarily unavailable. Please try again later.', {}, { cause });
}

function providerError(error) {
  if (error.status === 429) return new AppError(ERROR_CODES.RATE_LIMITED, 'Too many authentication requests. Please try again later.');
  if (INVALID_AUTH_CODES.has(error.code)) return unauthenticated();
  return unavailable(error);
}

function validRefreshToken(token) {
  return typeof token === 'string' && token.length > 0 && token.length <= 4096;
}

/** API code extracts cookies/headers; business logic accepts raw tokens, never caller-supplied user IDs or roles. */
function createSessionService({ createAuthClient, profiles, sessions, now = Date.now } = {}) {
  if (typeof createAuthClient !== 'function' || !profiles || typeof profiles.findByUserId !== 'function'
    || !sessions || typeof sessions.isActive !== 'function' || typeof now !== 'function') {
    throw new TypeError('Session services require an auth client factory, profiles, sessions and a clock.');
  }

  async function verifiedIdentity(accessToken) {
    const claims = readUnverifiedAccessClaims(accessToken, now());
    let client;
    let response;
    try { client = createAuthClient(); response = await client.auth.getUser(accessToken); }
    catch (error) { throw unavailable(error); }
    if (response?.error) throw providerError(response.error);
    const user = response?.data?.user;
    if (!user || typeof user.email !== 'string' || !user.email.trim()) throw unavailable();
    if (user.id !== claims.userId) throw unauthenticated();
    // Recheck expiry after the network round-trip. These claims are used only
    // after Supabase has authenticated the exact supplied token.
    readUnverifiedAccessClaims(accessToken, now());
    return { client, claims, user: { id: user.id, email: user.email.trim().toLowerCase() }, accessToken };
  }

  async function active(identity) {
    try { return await sessions.isActive({ sessionId: identity.claims.sessionId, userId: identity.user.id }) === true; }
    catch (error) { throw unavailable(error); }
  }

  async function authorizedUser(identity) {
    if (!await active(identity)) throw unauthenticated();
    let profile;
    try { profile = await profiles.findByUserId(identity.user.id); }
    catch (error) { throw unavailable(error); }
    return toPublicUser(profile, identity.user);
  }

  async function verifySession(accessToken) {
    return { user: await authorizedUser(await verifiedIdentity(accessToken)) };
  }

  async function refreshedIdentity(refreshToken) {
    let response;
    try { response = await createAuthClient().auth.refreshSession({ refresh_token: refreshToken }); }
    catch (error) { throw unavailable(error); }
    if (response?.error) {
      const error = providerError(response.error);
      if (error.code === ERROR_CODES.UNAUTHENTICATED) return null;
      throw error;
    }
    const session = response?.data?.session;
    const accessToken = session?.access_token;
    if (typeof accessToken !== 'string' || !accessToken) throw unavailable();
    try { return { ...await verifiedIdentity(accessToken), refreshedSession: session }; }
    catch (error) {
      if (error instanceof AppError && error.code === ERROR_CODES.UNAUTHENTICATED) throw unavailable(error);
      throw error;
    }
  }

  async function refreshSession(refreshToken) {
    if (!validRefreshToken(refreshToken)) throw unauthenticated();
    const identity = await refreshedIdentity(refreshToken);
    if (!identity) throw unauthenticated();
    try {
      const session = identity.refreshedSession;
      if (!validRefreshToken(session.refresh_token) || session.token_type !== 'bearer'
        || session.user?.id !== identity.user.id) throw unavailable();
      const user = await authorizedUser(identity);
      // Database checks must not cause an already-expired token to be returned.
      const { expiresAt } = readUnverifiedAccessClaims(identity.accessToken, now());
      return withPrivateSession(user, {
        accessToken: identity.accessToken,
        refreshToken: session.refresh_token,
        expiresAt,
        tokenType: 'bearer',
      });
    } catch (error) {
      // Rotation already succeeded. Discard this exact session if application
      // access is denied; cleanup failure never exposes the new credentials.
      try { await identity.client.auth.admin.signOut(identity.accessToken, 'local'); }
      catch { /* Preserve the original safe error if cleanup is unavailable. */ }
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function logout(credentials = {}) {
    if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Logout details must be an object.');
    }
    const { accessToken, refreshToken } = credentials;
    let identity;
    try { identity = await verifiedIdentity(accessToken); }
    catch (error) {
      if (!(error instanceof AppError) || error.code !== ERROR_CODES.UNAUTHENTICATED) throw error;
    }
    // An expired access token can still have a valid refresh cookie. Refresh
    // only to obtain the credential needed for revocation, never to grant access.
    if (!identity && validRefreshToken(refreshToken)) {
      identity = await refreshedIdentity(refreshToken);
    }
    if (!identity || !await active(identity)) return { message: 'Signed out.' };

    let response;
    try { response = await identity.client.auth.admin.signOut(identity.accessToken, 'local'); }
    catch (error) { throw unavailable(error); }
    if (!response || response.error) {
      // A concurrent logout may already have removed this exact session.
      if (response?.error && (INVALID_AUTH_CODES.has(response.error.code) || response.error.status === 404)
        && !await active(identity)) return { message: 'Signed out.' };
      if (response?.error?.status === 429) throw providerError(response.error);
      throw unavailable(response?.error);
    }
    // Do not report server-side revocation if the database still has the session.
    if (await active(identity)) throw unavailable(new Error('Supabase session revocation was not observed.'));
    return { message: 'Signed out.' };
  }

  return { verifySession, refreshSession, logout };
}

module.exports = { createSessionService };
