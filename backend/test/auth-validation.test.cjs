const assert = require('node:assert/strict');
const { test } = require('node:test');
const { AppError, ERROR_CODES } = require('../lib/app-error');
const { validateRegistrationInput, validateLoginInput, validateNewPassword } = require('../auth/validation');

const PASSWORD = 'OfficeA1!';
const registration = { name: 'Ayesha Rahman', email: 'ayesha@example.com', password: PASSWORD };

function rejectsField(callback, field) {
  assert.throws(callback, (error) => error instanceof AppError
    && error.code === ERROR_CODES.VALIDATION_ERROR
    && typeof error.fieldErrors[field] === 'string');
}

test('registration normalizes name/email, preserves passwords and excludes client-owned privileges', () => {
  const password = ' Aa1! ';
  const input = { name: '  Ayesha Rahman  ', email: '  AYESHA@Example.COM  ', password,
    role: 'admin', active: true, id: 'forged', passwordHash: 'forged' };
  assert.deepEqual(validateRegistrationInput(input), { name: 'Ayesha Rahman', email: 'ayesha@example.com', password });
  assert.equal(input.name, '  Ayesha Rahman  ');
});

for (const input of [undefined, null, [], 'text', 42]) {
  test(`rejects a non-object request: ${String(input)}`, () => {
    for (const validate of [validateRegistrationInput, validateLoginInput]) {
      assert.throws(() => validate(input), (error) => error instanceof AppError
        && error.code === ERROR_CODES.VALIDATION_ERROR);
    }
  });
}

test('returns field-specific errors together without including submitted secrets', () => {
  const secret = 'secret-value';
  assert.throws(() => validateRegistrationInput({ name: ' ', email: 'invalid', password: secret }), (error) => {
    assert.deepEqual(Object.keys(error.fieldErrors).sort(), ['email', 'name', 'password']);
    assert.equal(JSON.stringify(error).includes(secret), false);
    return true;
  });
});

for (const name of ['', '   ', 123, 'a'.repeat(121), 'Ayesha\u0000Rahman', 'Ayesha\ud800']) {
  test(`rejects an invalid name: ${JSON.stringify(name)}`, () => {
    rejectsField(() => validateRegistrationInput({ ...registration, name }), 'name');
  });
}

for (const email of ['', null, 'missing-at.example.com', 'a@@example.com', 'a@localhost', 'a b@example.com', 'a\u0000@example.com', 'a\ud800@example.com', `${'a'.repeat(243)}@example.com`]) {
  test(`rejects an invalid email: ${JSON.stringify(email)}`, () => {
    rejectsField(() => validateRegistrationInput({ ...registration, email }), 'email');
    rejectsField(() => validateLoginInput({ email, password: PASSWORD }), 'email');
  });
}

test('accepts names and email addresses at their length limits', () => {
  const input = { ...registration, name: 'a'.repeat(120), email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}` };
  assert.equal(input.email.length, 254);
  assert.equal(validateRegistrationInput(input).name.length, 120);
});

for (const password of [undefined, null, 123, '', 'Ab1!x', 'Abcdef1234!', '\ud800Aa1b!', 'abcdef1!', 'ABCDEF1!', 'Abcdef!', 'Abcdef1']) {
  test(`rejects an invalid new password: ${JSON.stringify(password)}`, () => {
    rejectsField(() => validateNewPassword(password), 'password');
    rejectsField(() => validateRegistrationInput({ ...registration, password }), 'password');
  });
}

test('new passwords accept both length boundaries and count Unicode code points accurately', () => {
  for (const password of ['Abc1!x', 'Abcdef12!?', ' Aa1! ', `Aa1!${'🔐'.repeat(6)}`]) {
    assert.equal(validateNewPassword(password), password);
    assert.equal(validateRegistrationInput({ ...registration, password }).password, password);
  }
  rejectsField(() => validateNewPassword('Aa1!🔐'), 'password');
  rejectsField(() => validateNewPassword(`Aa1!${'🔐'.repeat(7)}`), 'password');
});

test('missing uppercase, lowercase, number and special character have clear safe password errors', () => {
  for (const [password, requirement] of [['abcdef1!', 'uppercase'], ['ABCDEF1!', 'lowercase'], ['Abcdef!', 'number'], ['Abcdef1', 'special character']]) {
    assert.throws(() => validateNewPassword(password), error =>
      error.fieldErrors.password.includes(requirement) && !JSON.stringify(error).includes(password));
  }
});

test('whitespace and emoji do not satisfy the special-character requirement', () => {
  for (const password of ['Aa1bb ', 'Aa1🔐🔐🔐']) {
    assert.throws(() => validateNewPassword(password), error => error.fieldErrors.password.includes('special character'));
  }
});

test('login normalizes email without trimming or changing a supplied password', () => {
  assert.deepEqual(validateLoginInput({ email: '  AYESHA@Example.COM ', password: ' short ', role: 'admin' }),
    { email: 'ayesha@example.com', password: ' short ' });
});

test('login accepts existing short passwords but rejects missing or oversized values', () => {
  assert.equal(validateLoginInput({ email: registration.email, password: 'old' }).password, 'old');
  assert.equal(validateLoginInput({ email: registration.email, password: 'Legacy long passphrase' }).password, 'Legacy long passphrase');
  for (const password of [undefined, null, '', 123, 'a'.repeat(129)]) {
    rejectsField(() => validateLoginInput({ email: registration.email, password }), 'password');
  }
});
