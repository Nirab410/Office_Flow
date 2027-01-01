const { AppError, ERROR_CODES } = require('../lib/app-error');

const MIN_NEW_PASSWORD_LENGTH = 6;
const MAX_NEW_PASSWORD_LENGTH = 10;
const MAX_LOGIN_PASSWORD_LENGTH = 128;
const MAX_NAME_LENGTH = 120;
const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const SPECIAL_CHARACTERS = "!@#$%^&*()_+-=[]{};'\":|<>?,./`~";

function passwordError(password, minimumLength, maximumLength) {
  if (typeof password !== 'string' || password.length === 0) {
    return 'Password is required.';
  }
  // Bound the UTF-16 input before counting Unicode code points.
  if (password.length > maximumLength * 2) {
    return `Password must be at most ${maximumLength} characters.`;
  }
  if (!password.isWellFormed()) return 'Password contains invalid Unicode characters.';

  const length = Array.from(password).length;
  if (length > maximumLength) {
    return `Password must be at most ${maximumLength} characters.`;
  }
  if (length < minimumLength) {
    return `Password must be at least ${minimumLength} characters.`;
  }
  return null;
}

function newPasswordError(password) {
  const basicError = passwordError(password, MIN_NEW_PASSWORD_LENGTH, MAX_NEW_PASSWORD_LENGTH);
  if (basicError) return basicError;
  if (!/[A-Z]/.test(password)) return 'Include at least one uppercase letter (A-Z).';
  if (!/[a-z]/.test(password)) return 'Include at least one lowercase letter (a-z).';
  if (!/[0-9]/.test(password)) return 'Include at least one number (0-9).';
  if (!Array.from(password).some(character => SPECIAL_CHARACTERS.includes(character))) {
    return 'Include at least one special character (for example !, @ or #).';
  }
  return null;
}

function failIfInvalid(fieldErrors) {
  if (Object.keys(fieldErrors).length) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the submitted details.', fieldErrors);
  }
}

function requireObject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Request details must be an object.');
  }
}

function readEmail(value, fieldErrors) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!email || email.length > MAX_EMAIL_LENGTH || !email.isWellFormed()
    || CONTROL_CHARACTERS.test(email) || !EMAIL_PATTERN.test(email)) {
    fieldErrors.email = 'Enter a valid email address of at most 254 characters.';
  }
  return email;
}

function readName(value, fieldErrors) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > MAX_NAME_LENGTH * 2 || !name.isWellFormed()
    || CONTROL_CHARACTERS.test(name) || Array.from(name).length > MAX_NAME_LENGTH) {
    fieldErrors.name = 'Enter a name of at most 120 characters.';
  }
  return name;
}

function validateProfileName(value) {
  const fieldErrors = {};
  const name = readName(value, fieldErrors);
  failIfInvalid(fieldErrors);
  return name;
}

/** Validate a new password without trimming or otherwise changing the secret. */
function validateNewPassword(password) {
  const message = newPasswordError(password);
  failIfInvalid(message ? { password: message } : {});
  return password;
}

/** Return only the fields a self-registration request is allowed to supply. */
function validateRegistrationInput(input) {
  requireObject(input);
  const fieldErrors = {};
  const name = readName(input.name, fieldErrors);
  const email = readEmail(input.email, fieldErrors);
  const message = newPasswordError(input.password);
  if (message) fieldErrors.password = message;
  failIfInvalid(fieldErrors);

  // Role, account status and ownership will be assigned by the registration service.
  return { name, email, password: input.password };
}

/** Login accepts existing passwords without imposing a new minimum-length policy. */
function validateLoginInput(input) {
  requireObject(input);
  const fieldErrors = {};
  const email = readEmail(input.email, fieldErrors);
  const message = passwordError(input.password, 1, MAX_LOGIN_PASSWORD_LENGTH);
  if (message) fieldErrors.password = message;
  failIfInvalid(fieldErrors);
  return { email, password: input.password };
}

module.exports = { validateRegistrationInput, validateLoginInput, validateNewPassword, validateProfileName };
