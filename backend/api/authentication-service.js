const { createRegistrationService } = require('../auth/registration');
const { createLoginService } = require('../auth/login');
const { createSessionService } = require('../auth/sessions');
const { validateRegistrationInput, validateLoginInput } = require('../auth/validation');
const { readUnverifiedAccessClaims, unauthenticated } = require('../auth/access-token');
const { AppError, ERROR_CODES } = require('../lib/app-error');

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE,
    'Authentication is temporarily unavailable. Please try again later.', {}, { cause });
}

function buildAuthenticationService() {
  // Startup, health checks and missing/invalid credentials never load .env.
  const db = require('../config/db');
  const { createSupabaseAuthClient } = require('../config/supabase');
  const { createUserProfileRepository } = require('../repositories/user-profiles');
  const { createAuthSessionRepository } = require('../repositories/auth-sessions');
  const dependencies = {
    createAuthClient: createSupabaseAuthClient,
    profiles: createUserProfileRepository({ db }),
    sessions: createAuthSessionRepository({ db }),
  };
  return {
    ...createRegistrationService(dependencies),
    ...createLoginService(dependencies),
    ...createSessionService(dependencies),
    close: () => db.end(),
  };
}

function createLazyAuthenticationService({ buildService = buildAuthenticationService, now = Date.now } = {}) {
  if (typeof buildService !== 'function' || typeof now !== 'function') {
    throw new TypeError('Authentication requires a service builder and clock.');
  }
  let service;
  let closePromise;
  function call(method, input) {
    if (closePromise) throw unavailable();
    try {
      service ??= buildService();
      if (typeof service?.[method] !== 'function') throw new TypeError('Invalid authentication service.');
    } catch (error) { throw unavailable(error); }
    return service[method](input);
  }
  function refreshToken(token) {
    if (typeof token !== 'string' || !token || token.length > 4096) throw unauthenticated();
    return token;
  }
  return {
    async register(input) { return call('register', validateRegistrationInput(input)); },
    async login(input) { return call('login', validateLoginInput(input)); },
    async verifySession(token) {
      readUnverifiedAccessClaims(token, now());
      return call('verifySession', token);
    },
    async refreshSession(token) { return call('refreshSession', refreshToken(token)); },
    async logout({ accessToken, refreshToken: refresh } = {}) {
      if (closePromise) throw unavailable();
      try { readUnverifiedAccessClaims(accessToken, now()); }
      catch (error) {
        if (!(error instanceof AppError) || error.code !== ERROR_CODES.UNAUTHENTICATED) throw error;
        // Without usable credentials there is no server session to revoke.
        if (typeof refresh !== 'string' || !refresh || refresh.length > 4096) return { message: 'Signed out.' };
      }
      return call('logout', { accessToken, refreshToken: refresh });
    },
    close() {
      closePromise ??= Promise.resolve().then(() => service?.close?.());
      return closePromise;
    },
  };
}

module.exports = { createLazyAuthenticationService };
