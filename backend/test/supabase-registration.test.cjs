const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRegistrationService } = require('../auth/registration');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const input = { name: 'Ayesha Rahman', email: 'ayesha@example.com', password: 'OfficeFlow registration passphrase' };

function fixture({ response = { data: { user: { id: ID }, session: null }, error: null }, signUp, profiles } = {}) {
  const calls = { clients: 0, requests: [], profiles: [], roleChecks: 0 };
  const repository = profiles || {
    async assertEmployeeRole() { calls.roleChecks++; },
    async ensureEmployeeProfile(details) { calls.profiles.push(details); return true; },
  };
  const service = createRegistrationService({
    createAuthClient() {
      calls.clients++;
      return { auth: { async signUp(details) {
        calls.requests.push(details);
        return signUp ? signUp(details) : response;
      } } };
    },
    profiles: repository,
  });
  return { service, calls };
}

function hasCode(code) { return error => error instanceof AppError && error.code === code; }

test('normalized signup delegates the unchanged password to Supabase and provisions the profile', async () => {
  const { service, calls } = fixture();
  const password = '  Keep these password spaces  ';
  const result = await service.register({ ...input, name: ' Ayesha Rahman ', email: ' AYESHA@EXAMPLE.COM ', password,
    role: 'Admin', role_id: 1, id: 'forged', is_active: false, options: { data: { role: 'admin' } } });
  assert.deepEqual(calls.requests, [{ email: input.email, password, options: { data: { full_name: input.name } } }]);
  assert.deepEqual(calls.profiles, [{ userId: ID, email: input.email, name: input.name }]);
  assert.equal(calls.roleChecks, 1);
  assert.deepEqual(Object.keys(result), ['message']);
});

test('signup session tokens and private provider records never enter the result', async () => {
  const { service } = fixture({ response: { data: { user: { id: ID, user_metadata: { role: 'admin' } },
    session: { access_token: 'secret-access', refresh_token: 'secret-refresh' } }, error: null } });
  const result = await service.register(input);
  assert.deepEqual(Object.keys(result), ['message']);
  assert.equal(JSON.stringify(result).includes('secret-'), false);
  assert.equal(JSON.stringify(result).includes(ID), false);
});

test('each registration gets an isolated authentication client', async () => {
  const { service, calls } = fixture();
  await Promise.all([service.register(input), service.register({ ...input, email: 'other@example.com' })]);
  assert.equal(calls.clients, 2);
});

for (const code of ['user_already_exists', 'email_exists']) {
  test(`${code} receives the same response as a new signup without touching its profile`, async () => {
    const successful = fixture();
    const duplicate = fixture({ response: { data: null, error: { code } } });
    assert.deepEqual(await duplicate.service.register(input), await successful.service.register(input));
    assert.equal(duplicate.calls.profiles.length, 0);
  });
}

test('obfuscated signup identities cannot change the public registration response', async () => {
  const real = fixture();
  const fake = fixture({ profiles: { async assertEmployeeRole() {}, async ensureEmployeeProfile() { return false; } } });
  assert.deepEqual(await fake.service.register(input), await real.service.register(input));
});

test('invalid input stops before configuration, database and provider calls', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.register({ ...input, password: 'short' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(calls.clients, 0);
  assert.equal(calls.roleChecks, 0);
  assert.equal(calls.requests.length, 0);
});

test('a missing Employee role stops signup before an Auth account is created', async () => {
  const { service, calls } = fixture({ profiles: {
    async assertEmployeeRole() { throw new Error('Missing role'); },
    async ensureEmployeeProfile() { assert.fail('Must stop before profile creation.'); },
  } });
  await assert.rejects(service.register(input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  assert.equal(calls.requests.length, 0);
});

for (const [providerError, code] of [
  [{ code: 'weak_password' }, ERROR_CODES.VALIDATION_ERROR],
  [{ code: 'email_address_invalid' }, ERROR_CODES.VALIDATION_ERROR],
  [{ code: 'validation_failed' }, ERROR_CODES.VALIDATION_ERROR],
  [{ code: 'signup_disabled' }, ERROR_CODES.FORBIDDEN],
  [{ status: 429 }, ERROR_CODES.RATE_LIMITED],
  [{ code: 'unexpected_failure', message: 'private provider diagnostics' }, ERROR_CODES.SERVICE_UNAVAILABLE],
]) {
  test(`maps provider failure ${providerError.code || providerError.status} to ${code}`, async () => {
    const { service, calls } = fixture({ response: { data: null, error: providerError } });
    await assert.rejects(service.register(input), error => hasCode(code)(error)
      && !JSON.stringify(error).includes('private provider diagnostics'));
    assert.equal(calls.profiles.length, 0);
  });
}

test('network failures produce a safe service error with a private diagnostic cause', async () => {
  const failure = new Error('Internal transport failure');
  const { service } = fixture({ signUp: async () => { throw failure; } });
  await assert.rejects(service.register(input), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
    && error.cause === failure && !JSON.stringify(error).includes(failure.message));
});

for (const response of [null, { data: null }, { data: { user: {} } }, { data: { user: { id: 'not-a-uuid' } } }]) {
  test(`rejects an incomplete provider response: ${JSON.stringify(response)}`, async () => {
    const { service, calls } = fixture({ response });
    await assert.rejects(service.register(input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(calls.profiles.length, 0);
  });
}

test('profile persistence failures are not reported as successful registrations', async () => {
  const { service } = fixture({ profiles: {
    async assertEmployeeRole() {},
    async ensureEmployeeProfile() { throw new Error('Database unavailable'); },
  } });
  await assert.rejects(service.register(input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
});
