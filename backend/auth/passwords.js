const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { validateNewPassword, validateLoginPassword } = require('./validation');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const deriveKey = promisify(scrypt);
const OPTIONS = Object.freeze({ N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
const KEY_LENGTH = 64;
const PREFIX = `scrypt$${OPTIONS.N}$${OPTIONS.r}$${OPTIONS.p}`;
const SALT_PATTERN = /^[a-f0-9]{32}$/;
const KEY_PATTERN = /^[a-f0-9]{128}$/;

/** Store the returned value as passwordHash; never store or return the password. */
async function hashPassword(password) {
  validateNewPassword(password);
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, KEY_LENGTH, OPTIONS);
  return `${PREFIX}$${salt.toString('hex')}$${key.toString('hex')}`;
}

/** Malformed or unsupported stored hashes fail closed without executing their costs. */
async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || storedHash.length !== PREFIX.length + 1 + 32 + 1 + 128) return false;
  const [algorithm, cost, blockSize, parallelization, salt, key] = storedHash.split('$');
  if (`${algorithm}$${cost}$${blockSize}$${parallelization}` !== PREFIX
    || !SALT_PATTERN.test(salt) || !KEY_PATTERN.test(key)) return false;

  try {
    validateLoginPassword(password);
  } catch (error) {
    if (error instanceof AppError && error.code === ERROR_CODES.VALIDATION_ERROR) return false;
    throw error;
  }

  const actual = await deriveKey(password, Buffer.from(salt, 'hex'), KEY_LENGTH, OPTIONS);
  return timingSafeEqual(actual, Buffer.from(key, 'hex'));
}

module.exports = { hashPassword, verifyPassword };
