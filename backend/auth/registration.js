const { validateRegistrationInput } = require('./validation');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const MESSAGE = 'Registration request received. If email confirmation is required, check your inbox before signing in.';
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE,
    'Registration is temporarily unavailable. Please try again later.', {}, { cause });
}

function handleAuthError(error) {
  if (['user_already_exists', 'email_exists'].includes(error.code)) return;
  if (error.status === 429) {
    throw new AppError(ERROR_CODES.RATE_LIMITED, 'Too many registration requests. Please try again later.');
  }
  if (error.code === 'signup_disabled') {
    throw new AppError(ERROR_CODES.FORBIDDEN, 'Registration is currently disabled.');
  }
  if (error.code === 'weak_password') {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the submitted details.',
      { password: 'Choose a stronger password that meets the project password policy.' });
  }
  if (['email_address_invalid', 'validation_failed'].includes(error.code)) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'The registration details could not be accepted.');
  }
  throw unavailable(error);
}

/** Supabase owns credentials; Node validates input and provisions the application profile. */
function createRegistrationService({ createAuthClient, profiles } = {}) {
  if (typeof createAuthClient !== 'function' || !profiles
    || typeof profiles.assertEmployeeRole !== 'function' || typeof profiles.ensureEmployeeProfile !== 'function') {
    throw new TypeError('Registration requires an auth client factory and a user-profile repository.');
  }

  async function register(input) {
    const { name, email, password } = validateRegistrationInput(input);
    let client;
    try {
      client = createAuthClient();
      await profiles.assertEmployeeRole();
    } catch (error) { throw unavailable(error); }

    let response;
    try {
      response = await client.auth.signUp({ email, password, options: { data: { full_name: name } } });
    } catch (error) { throw unavailable(error); }
    if (response?.error) {
      handleAuthError(response.error);
      return { message: MESSAGE };
    }

    const userId = response?.data?.user?.id;
    if (typeof userId !== 'string' || !UUID_PATTERN.test(userId)) throw unavailable();
    try {
      await profiles.ensureEmployeeProfile({ userId, email, name });
    } catch (error) { throw unavailable(error); }

    // New and duplicate requests have the same public response. Account IDs,
    // raw provider records and signup session tokens stay out of this result.
    return { message: MESSAGE };
  }

  return { register };
}

module.exports = { createRegistrationService };
