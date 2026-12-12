const { validateLoginInput, validateProfileName } = require('./validation');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ROLES = new Map([['Admin', 'admin'], ['Manager', 'manager'], ['HR', 'hr'], ['Employee', 'employee']]);
const INVALID_CREDENTIALS = 'Unable to sign in. Check your credentials and confirm your email if required.';

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE,
    'Sign-in is temporarily unavailable. Please try again later.', {}, { cause });
}

function handleAuthError(error) {
  if (error.status === 429) throw new AppError(ERROR_CODES.RATE_LIMITED, 'Too many sign-in attempts. Please try again later.');
  if (['invalid_credentials', 'invalid_grant', 'user_not_found', 'email_not_confirmed', 'user_banned'].includes(error.code)) {
    throw new AppError(ERROR_CODES.UNAUTHENTICATED, INVALID_CREDENTIALS);
  }
  throw unavailable(error);
}

function recoveryName(user) {
  try { return validateProfileName(user.user_metadata?.full_name); }
  catch (error) {
    if (error instanceof AppError && error.code === ERROR_CODES.VALIDATION_ERROR) return 'OfficeFlow employee';
    throw error;
  }
}

async function discardSession(client) {
  try { await client.auth.signOut({ scope: 'local' }); }
  catch { /* Denied login still fails closed if best-effort session cleanup is unavailable. */ }
}

/** Verify credentials with Supabase, then authorize using fresh application database data. */
function createLoginService({ createAuthClient, profiles, now = Date.now } = {}) {
  if (typeof createAuthClient !== 'function' || !profiles || typeof profiles.findByUserId !== 'function'
    || typeof profiles.assertEmployeeRole !== 'function' || typeof profiles.ensureEmployeeProfile !== 'function'
    || typeof now !== 'function') {
    throw new TypeError('Login requires an auth client factory, profile repository and clock function.');
  }

  async function login(input) {
    const { email, password } = validateLoginInput(input);
    let client;
    let response;
    try {
      client = createAuthClient();
      response = await client.auth.signInWithPassword({ email, password });
    } catch (error) { throw unavailable(error); }
    if (response?.error) handleAuthError(response.error);

    try {
      const user = response?.data?.user;
      const session = response?.data?.session;
      const currentSeconds = Math.floor(now() / 1000);
      const expiresAt = session?.expires_at ?? (Number.isSafeInteger(session?.expires_in)
        ? currentSeconds + session.expires_in : NaN);
      if (!Number.isSafeInteger(currentSeconds) || typeof user?.id !== 'string' || !UUID_PATTERN.test(user.id)
        || typeof user.email !== 'string' || user.email.trim().toLowerCase() !== email
        || session?.user?.id !== user.id || session.token_type !== 'bearer'
        || typeof session.access_token !== 'string' || !session.access_token
        || typeof session.refresh_token !== 'string' || !session.refresh_token
        || !Number.isSafeInteger(expiresAt) || expiresAt <= currentSeconds) {
        throw unavailable();
      }

      let profile = await profiles.findByUserId(user.id);
      if (!profile) {
        // Recover a profile only after successful password authentication.
        // The adapter assigns Employee and never overwrites an existing profile.
        await profiles.assertEmployeeRole();
        await profiles.ensureEmployeeProfile({ userId: user.id, email, name: recoveryName(user) });
        profile = await profiles.findByUserId(user.id);
      }
      const role = ROLES.get(profile?.role);
      if (!profile || profile.id !== user.id || profile.active !== true || !role
        || typeof profile.name !== 'string' || !profile.name.trim()) {
        throw new AppError(ERROR_CODES.FORBIDDEN, 'This account does not have access to OfficeFlow.');
      }

      const result = { user: { id: profile.id, name: profile.name, email, role, active: true } };
      // The API can read result.session to set HttpOnly cookies. An accidental
      // JSON response or object spread includes only the public user view.
      Object.defineProperty(result, 'session', { value: {
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        expiresAt,
        tokenType: 'bearer',
      } });
      return result;
    } catch (error) {
      await discardSession(client);
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  return { login };
}

module.exports = { createLoginService };
