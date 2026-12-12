const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createLoginService } = require('../auth/login');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER_ID = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const NOW = Date.parse('2026-12-12T12:00:00Z');
const input = { email: 'ayesha@example.com', password: 'OfficeFlow example passphrase' };
const baseProfile = { id: ID, name: 'Ayesha Rahman', role: 'Employee', active: true };

function success() {
  return { data: {
    user: { id: ID, email: input.email, user_metadata: { full_name: 'Ayesha Rahman', role: 'admin' } },
    session: { access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token',
      expires_at: NOW / 1000 + 3600, expires_in: 3600, token_type: 'bearer', user: { id: ID } },
  }, error: null };
}

function fixture({ response = success(), profile = { ...baseProfile }, profiles, signIn, cleanupFailure } = {}) {
  const calls = { clients: 0, credentials: [], lookups: [], recovery: [], roleChecks: 0, signouts: [] };
  const repository = profiles || {
    async findByUserId(id) { calls.lookups.push(id); return profile; },
    async assertEmployeeRole() { calls.roleChecks++; },
    async ensureEmployeeProfile(details) { calls.recovery.push(details); },
  };
  const service = createLoginService({
    now: () => NOW,
    createAuthClient() {
      calls.clients++;
      return { auth: {
        async signInWithPassword(details) { calls.credentials.push(details); return signIn ? signIn(details) : response; },
        async signOut(options) { calls.signouts.push(options); if (cleanupFailure) throw cleanupFailure; return { error: null }; },
      } };
    },
    profiles: repository,
  });
  return { service, calls };
}

function hasCode(code) { return error => error instanceof AppError && error.code === code; }

test('login normalizes credentials and exposes a safe user plus a private session', async () => {
  const { service, calls } = fixture();
  const password = '  Preserve the login password  ';
  const result = await service.login({ email: ' AYESHA@EXAMPLE.COM ', password, role: 'admin', active: true });
  assert.deepEqual(calls.credentials, [{ email: input.email, password }]);
  assert.deepEqual(result.user, { id: ID, name: baseProfile.name, email: input.email, role: 'employee', active: true });
  assert.deepEqual(result.session, { accessToken: 'fixture-access-token', refreshToken: 'fixture-refresh-token',
    expiresAt: NOW / 1000 + 3600, tokenType: 'bearer' });
  assert.deepEqual(Object.keys(result), ['user']);
  assert.deepEqual({ ...result }, { user: result.user });
  assert.equal(JSON.stringify(result).includes('fixture-'), false);
  assert.deepEqual(calls.lookups, [ID]);
  assert.equal(calls.recovery.length, 0);
  assert.equal(calls.signouts.length, 0);
});

for (const [databaseRole, expected] of [['Admin', 'admin'], ['Manager', 'manager'], ['HR', 'hr'], ['Employee', 'employee']]) {
  test(`uses the trusted ${databaseRole} database role`, async () => {
    const { service } = fixture({ profile: { ...baseProfile, role: databaseRole } });
    assert.equal((await service.login(input)).user.role, expected);
  });
}

for (const role of ['Owner', 'toString']) {
  test(`denies an unsupported database role: ${role}`, async () => {
    const { service, calls } = fixture({ profile: { ...baseProfile, role } });
    await assert.rejects(service.login(input), hasCode(ERROR_CODES.FORBIDDEN));
    assert.deepEqual(calls.signouts, [{ scope: 'local' }]);
  });
}

for (const active of [false, null]) {
  test(`denies inactive accounts (${String(active)}) without creating another profile`, async () => {
    const { service, calls } = fixture({ profile: { ...baseProfile, active } });
    await assert.rejects(service.login(input), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.recovery.length, 0);
    assert.deepEqual(calls.signouts, [{ scope: 'local' }]);
  });
}

test('a profile for a different user cannot be used for login', async () => {
  const { service } = fixture({ profile: { ...baseProfile, id: OTHER_ID } });
  await assert.rejects(service.login(input), hasCode(ERROR_CODES.FORBIDDEN));
});

test('a missing profile is recovered only after password authentication', async () => {
  let saved = null;
  const events = [];
  const { service } = fixture({
    signIn: async () => { events.push('authenticated'); return success(); },
    profiles: {
      async findByUserId() { events.push('lookup'); return saved; },
      async assertEmployeeRole() { events.push('role-check'); },
      async ensureEmployeeProfile(details) {
        events.push('provisioned');
        assert.deepEqual(details, { userId: ID, email: input.email, name: baseProfile.name });
        saved = { ...baseProfile };
      },
    },
  });
  assert.equal((await service.login(input)).user.role, 'employee');
  assert.deepEqual(events, ['authenticated', 'lookup', 'role-check', 'provisioned', 'lookup']);
});

for (const fullName of [undefined, ' ', { role: 'admin' }, 'a'.repeat(121), 'Invalid\u0000Name']) {
  test(`recovery uses a safe fallback for invalid name metadata: ${JSON.stringify(fullName)}`, async () => {
    const response = success();
    response.data.user.user_metadata.full_name = fullName;
    let saved = null;
    const { service } = fixture({ response, profiles: {
      async findByUserId() { return saved; }, async assertEmployeeRole() {},
      async ensureEmployeeProfile(details) {
        assert.equal(details.name, 'OfficeFlow employee');
        assert.equal(Object.hasOwn(details, 'role'), false);
        saved = { ...baseProfile, name: details.name };
      },
    } });
    assert.equal((await service.login(input)).user.name, 'OfficeFlow employee');
  });
}

test('unsuccessful profile recovery fails closed and discards the session', async () => {
  const { service, calls } = fixture({ profile: null });
  await assert.rejects(service.login(input), hasCode(ERROR_CODES.FORBIDDEN));
  assert.equal(calls.recovery.length, 1);
  assert.equal(calls.signouts.length, 1);
});

test('invalid login input never calls Supabase or the database', async () => {
  const { service, calls } = fixture();
  await assert.rejects(service.login({ ...input, password: '' }), hasCode(ERROR_CODES.VALIDATION_ERROR));
  assert.equal(calls.clients, 0);
  assert.equal(calls.lookups.length, 0);
});

for (const code of ['invalid_credentials', 'invalid_grant', 'user_not_found', 'email_not_confirmed', 'user_banned']) {
  test(`credential failure ${code} uses the same generic response`, async () => {
    const { service, calls } = fixture({ response: { data: null, error: { code, message: 'private provider details' } } });
    await assert.rejects(service.login(input), error => hasCode(ERROR_CODES.UNAUTHENTICATED)(error)
      && error.message === 'Unable to sign in. Check your credentials and confirm your email if required.'
      && !JSON.stringify(error).includes('private provider details'));
    assert.equal(calls.lookups.length, 0);
  });
}

for (const [error, expected] of [[{ status: 429 }, ERROR_CODES.RATE_LIMITED],
  [{ status: 500, code: 'unexpected_failure' }, ERROR_CODES.SERVICE_UNAVAILABLE]]) {
  test(`maps provider status ${error.status} to ${expected}`, async () => {
    const { service } = fixture({ response: { data: null, error } });
    await assert.rejects(service.login(input), hasCode(expected));
  });
}

test('transport errors keep diagnostics out of the public error', async () => {
  const failure = new Error('Private network details');
  const { service } = fixture({ signIn: async () => { throw failure; } });
  await assert.rejects(service.login(input), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
    && error.cause === failure && !JSON.stringify(error).includes(failure.message));
});

test('database failures discard the new session and return a safe service error', async () => {
  const failure = new Error('Private database details');
  const { service, calls } = fixture({ profiles: {
    async findByUserId() { throw failure; }, async assertEmployeeRole() {}, async ensureEmployeeProfile() {},
  } });
  await assert.rejects(service.login(input), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
    && error.cause === failure && !JSON.stringify(error).includes(failure.message));
  assert.equal(calls.signouts.length, 1);
});

test('cleanup failure cannot turn a denied login into successful access', async () => {
  const { service } = fixture({ profile: { ...baseProfile, active: false }, cleanupFailure: new Error('Offline') });
  await assert.rejects(service.login(input), hasCode(ERROR_CODES.FORBIDDEN));
});

test('expires_in is supported when the provider omits expires_at', async () => {
  const response = success(); delete response.data.session.expires_at;
  const { service } = fixture({ response });
  assert.equal((await service.login(input)).session.expiresAt, NOW / 1000 + 3600);
});

for (const [label, change] of [
  ['missing session', r => { r.data.session = null; }],
  ['expired session', r => { r.data.session.expires_at = NOW / 1000; }],
  ['missing access token', r => { r.data.session.access_token = ''; }],
  ['missing refresh token', r => { r.data.session.refresh_token = ''; }],
  ['mismatched session user', r => { r.data.session.user.id = OTHER_ID; }],
  ['mismatched email', r => { r.data.user.email = 'other@example.com'; }],
  ['invalid identity', r => { r.data.user.id = 'invalid'; }],
  ['invalid expiry', r => { r.data.session.expires_at = 'later'; }],
]) {
  test(`rejects ${label} before loading a profile or exposing tokens`, async () => {
    const response = success(); change(response);
    const { service, calls } = fixture({ response });
    await assert.rejects(service.login(input), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(calls.lookups.length, 0);
    assert.equal(calls.signouts.length, 1);
  });
}
