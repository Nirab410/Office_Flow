const assert = require('node:assert/strict');
const { before, test } = require('node:test');
const { hashPassword, verifyPassword } = require('../auth/passwords');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const PASSWORD = 'OfficeFlow example passphrase';
let storedHash;
before(async () => { storedHash = await hashPassword(PASSWORD); });

test('hashing uses independent random salts for the same password', async () => {
  const secondHash = await hashPassword(PASSWORD);
  assert.notEqual(storedHash, secondHash);
  assert.match(storedHash, /^scrypt\$131072\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.equal(storedHash.includes(PASSWORD), false);
});

test('verifies the original password and rejects a different password', async () => {
  assert.equal(await verifyPassword(PASSWORD, storedHash), true);
  assert.equal(await verifyPassword('An incorrect example password', storedHash), false);
});

test('password whitespace and Unicode survive hashing unchanged', async () => {
  const password = '  🔐 Keep these password spaces  ';
  const hash = await hashPassword(password);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword(password.trim(), hash), false);
});

test('rejects malformed, truncated or unsupported hashes before deriving a key', async () => {
  const malformed = [undefined, null, 123, '', 'not-a-hash', `${storedHash}$extra`, storedHash.slice(0, -1),
    storedHash.replace('scrypt', 'bcrypt'), storedHash.replace('$131072$', '$262144$'),
    storedHash.replace('$8$', '$9$'), storedHash.replace('$1$', '$2$'),
    `${storedHash.slice(0, -1)}z`];
  for (const hash of malformed) assert.equal(await verifyPassword(PASSWORD, hash), false);
});

test('rejects invalid password inputs safely during verification', async () => {
  for (const password of [undefined, null, 123, '', 'a'.repeat(129), '\ud800'.repeat(15)]) {
    assert.equal(await verifyPassword(password, storedHash), false);
  }
});

test('refuses to hash a password that fails the new-account policy', async () => {
  await assert.rejects(hashPassword('demo123'), (error) => error instanceof AppError
    && error.code === ERROR_CODES.VALIDATION_ERROR && Boolean(error.fieldErrors.password));
});
