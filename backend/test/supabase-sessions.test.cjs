const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSessionService } = require('../auth/sessions');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const ID = 'df350f34-70d2-438c-85fa-212c53b6039a';
const OTHER_ID = '2fd34c56-f75a-4ef5-af6e-0e3c1e2b2c2b';
const SID = '4eb8e251-452e-4c63-977d-99b928f82136';
const OTHER_SID = 'ba568481-e124-4563-a7bf-d2cdad73647a';
const NOW = Date.parse('2026-12-12T12:00:00Z');
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
// Fake tokens are accepted only by the simulated Auth server in these tests.
function token(overrides = {}) {
  return `${encode({ alg: 'HS256' })}.${encode({ sub: ID, session_id: SID, exp: NOW / 1000 + 3600, ...overrides })}.test-signature`;
}

function fixture({ authError, user = { id: ID, email: 'AYESHA@example.com', user_metadata: { role: 'admin' } },
  applicationProfile = { ...profile }, sessionActive = true, failDatabase, failProvider,
  logoutError, leaveSessionActive = false, concurrentLogout = false, refreshError, refreshResponse,
  failRefresh, failProfile, failLogout,
  clock = () => NOW } = {}) {
  const calls = { getUser: [], active: [], profiles: [], logout: [], refresh: [], clients: 0 };
  let active = sessionActive;
  const service = createSessionService({
    now: clock,
    createAuthClient() {
      calls.clients++;
      return { auth: {
        async getUser(accessToken) {
          calls.getUser.push(accessToken);
          if (failProvider) throw failProvider;
          return { data: { user }, error: authError || null };
        },
        async refreshSession(details) {
          calls.refresh.push(details);
          if (failRefresh) throw failRefresh;
          return refreshResponse !== undefined ? refreshResponse : {
            data: { session: { access_token: token(), refresh_token: 'renewed-refresh', token_type: 'bearer', user: { id: ID } } },
            error: refreshError || null,
          };
        },
        admin: { async signOut(accessToken, scope) {
          calls.logout.push({ accessToken, scope });
          if (failLogout) throw failLogout;
          if ((!logoutError && !leaveSessionActive) || concurrentLogout) active = false;
          return { data: null, error: logoutError || null };
        } },
      } };
    },
    sessions: { async isActive(details) {
      calls.active.push(details);
      if (failDatabase) throw failDatabase;
      return active;
    } },
    profiles: { async findByUserId(id) {
      calls.profiles.push(id);
      if (failProfile) throw failProfile;
      return applicationProfile;
    } },
  });
  return { service, calls };
}

const hasCode = code => error => error instanceof AppError && error.code === code;

test('verification authenticates the exact token and uses current database identity and role', async () => {
  const { service, calls } = fixture();
  const accessToken = token({ role: 'admin', user_metadata: { role: 'admin' } });
  assert.deepEqual(await service.verifySession(accessToken), {
    user: { id: ID, name: 'Ayesha', email: 'ayesha@example.com', role: 'employee', active: true },
  });
  assert.deepEqual(calls.getUser, [accessToken]);
  assert.deepEqual(calls.active, [{ sessionId: SID, userId: ID }]);
  assert.deepEqual(calls.profiles, [ID]);
});

test('signature rejection prevents decoded claims from reaching database checks', async () => {
  const { service, calls } = fixture({ authError: { code: 'bad_jwt' } });
  await assert.rejects(service.verifySession(token()), hasCode(ERROR_CODES.UNAUTHENTICATED));
  assert.equal(calls.active.length, 0);
  assert.equal(calls.profiles.length, 0);
});

for (const accessToken of [undefined, null, '', 'not-a-jwt', 'Bearer token', 'a'.repeat(16385),
  `${encode({})}.${encode(null)}.signature`, token({ session_id: 'forged' }),
  token({ sub: 'forged' }), token({ exp: NOW / 1000 }), token({ exp: 'future' })]) {
  test('missing, malformed or expired tokens fail before contacting Auth', async () => {
    const { service, calls } = fixture();
    await assert.rejects(service.verifySession(accessToken), hasCode(ERROR_CODES.UNAUTHENTICATED));
    assert.equal(calls.clients, 0);
    assert.equal(calls.active.length, 0);
  });
}

test('a verified user must match the token subject', async () => {
  const { service, calls } = fixture({ user: { id: OTHER_ID, email: 'other@example.com' } });
  await assert.rejects(service.verifySession(token()), hasCode(ERROR_CODES.UNAUTHENTICATED));
  assert.equal(calls.active.length, 0);
});

test('a token that expires during the Auth request is denied before database access', async () => {
  let reads = 0;
  const { service, calls } = fixture({ clock: () => reads++ === 0 ? NOW : NOW + 3601000 });
  await assert.rejects(service.verifySession(token()), hasCode(ERROR_CODES.UNAUTHENTICATED));
  assert.equal(calls.getUser.length, 1);
  assert.equal(calls.active.length, 0);
});

for (const sessionActive of [false, null, 'true']) {
  test(`revoked, expired or invalid database session states fail closed: ${String(sessionActive)}`, async () => {
    const { service, calls } = fixture({ sessionActive });
    await assert.rejects(service.verifySession(token()), hasCode(ERROR_CODES.UNAUTHENTICATED));
    assert.equal(calls.profiles.length, 0);
  });
}

for (const applicationProfile of [null, { ...profile, active: false }, { ...profile, active: null },
  { ...profile, role: 'Owner' }, { ...profile, id: OTHER_ID }]) {
  test('missing, disabled or unsupported profiles are denied without creating a profile', async () => {
    const { service } = fixture({ applicationProfile });
    await assert.rejects(service.verifySession(token()), hasCode(ERROR_CODES.FORBIDDEN));
  });
}

test('role changes and deactivation take effect on subsequent verification calls', async () => {
  const mutable = { ...profile };
  const { service } = fixture({ applicationProfile: mutable });
  assert.equal((await service.verifySession(token())).user.role, 'employee');
  mutable.role = 'Manager';
  assert.equal((await service.verifySession(token())).user.role, 'manager');
  mutable.active = false;
  await assert.rejects(service.verifySession(token()), hasCode(ERROR_CODES.FORBIDDEN));
});

for (const [authError, expected] of [[{ code: 'session_not_found' }, ERROR_CODES.UNAUTHENTICATED],
  [{ status: 429 }, ERROR_CODES.RATE_LIMITED], [{ status: 500 }, ERROR_CODES.SERVICE_UNAVAILABLE]]) {
  test(`provider errors map safely to ${expected}`, async () => {
    const { service } = fixture({ authError });
    await assert.rejects(service.verifySession(token()), hasCode(expected));
  });
}

for (const failureOption of ['failDatabase', 'failProvider']) {
  test(`${failureOption} does not become an authenticated or anonymous fallback`, async () => {
    const failure = new Error('Private diagnostic details');
    const { service } = fixture({ [failureOption]: failure });
    await assert.rejects(service.verifySession(token()), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
      && !JSON.stringify(error).includes(failure.message));
  });
}

test('logout revokes only the current session and its old token fails verification afterward', async () => {
  const { service, calls } = fixture();
  const accessToken = token();
  await service.verifySession(accessToken);
  assert.deepEqual(await service.logout({ accessToken, refreshToken: 'unused-refresh', scope: 'global', userId: OTHER_ID }),
    { message: 'Signed out.' });
  assert.deepEqual(calls.logout, [{ accessToken, scope: 'local' }]);
  assert.equal(calls.refresh.length, 0);
  await assert.rejects(service.verifySession(accessToken), hasCode(ERROR_CODES.UNAUTHENTICATED));
  assert.deepEqual(await service.logout({ accessToken }), { message: 'Signed out.' });
  assert.equal(calls.logout.length, 1);
});

test('logout does not require an active application profile', async () => {
  const { service, calls } = fixture({ applicationProfile: { ...profile, active: false } });
  assert.deepEqual(await service.logout({ accessToken: token() }), { message: 'Signed out.' });
  assert.equal(calls.profiles.length, 0);
  assert.equal(calls.logout.length, 1);
});

test('missing and invalid logout credentials are idempotent and never expose tokens', async () => {
  const { service, calls } = fixture();
  for (const credentials of [undefined, {}, { accessToken: 'invalid' }, { refreshToken: 123 }, { refreshToken: 'x'.repeat(4097) }]) {
    assert.deepEqual(await service.logout(credentials), { message: 'Signed out.' });
  }
  assert.equal(calls.clients, 0);
});

test('an expired access token can use its refresh cookie solely to revoke the session', async () => {
  const { service, calls } = fixture();
  const result = await service.logout({ accessToken: token({ exp: NOW / 1000 - 1 }), refreshToken: 'private-refresh' });
  assert.deepEqual(calls.refresh, [{ refresh_token: 'private-refresh' }]);
  assert.deepEqual(calls.logout, [{ accessToken: token(), scope: 'local' }]);
  assert.equal(JSON.stringify(result).includes('private-refresh'), false);
  assert.equal(calls.profiles.length, 0);
});

test('invalid refresh credentials are treated as already signed out', async () => {
  const { service, calls } = fixture({ refreshError: { code: 'refresh_token_not_found' } });
  assert.deepEqual(await service.logout({ refreshToken: 'invalid-refresh' }), { message: 'Signed out.' });
  assert.equal(calls.logout.length, 0);
});

test('refresh errors and malformed refresh results are not reported as successful remote logout', async () => {
  for (const response of [{ data: null, error: { status: 500 } }, { data: null, error: null },
    { data: { session: { access_token: 'invalid' } }, error: null }]) {
    const { service } = fixture({ refreshResponse: response });
    await assert.rejects(service.logout({ refreshToken: 'private-refresh' }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
  }
});

test('provider revocation failure is surfaced without exposing its diagnostics', async () => {
  const { service } = fixture({ logoutError: { status: 500, message: 'Private provider failure' } });
  await assert.rejects(service.logout({ accessToken: token() }), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
    && !JSON.stringify(error).includes('Private provider failure'));
});

test('provider success is not enough if the database session remains active', async () => {
  const { service } = fixture({ leaveSessionActive: true });
  await assert.rejects(service.logout({ accessToken: token() }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
});

test('a concurrent logout is idempotent only after the session has actually ended', async () => {
  const alreadyEnded = fixture({ logoutError: { status: 404 }, concurrentLogout: true });
  assert.deepEqual(await alreadyEnded.service.logout({ accessToken: token() }), { message: 'Signed out.' });
  const stillActive = fixture({ logoutError: { status: 404 } });
  await assert.rejects(stillActive.service.logout({ accessToken: token() }), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
});

test('session and user IDs are taken from the authenticated token, not supplied logout fields', async () => {
  const { service, calls } = fixture();
  await service.logout({ accessToken: token(), sessionId: OTHER_SID, userId: OTHER_ID });
  assert.equal(calls.active.every(check => check.sessionId === SID && check.userId === ID), true);
});

test('refresh returns the renewed token pair privately after authenticating it and checking application access', async () => {
  const { service, calls } = fixture({ applicationProfile: { ...profile, role: 'Manager' } });
  const result = await service.refreshSession('previous-refresh');
  const publicResult = { user: { id: ID, name: 'Ayesha', email: 'ayesha@example.com', role: 'manager', active: true } };
  assert.deepEqual(result, publicResult);
  assert.deepEqual({ ...result }, publicResult);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), publicResult);
  assert.deepEqual(result.session, {
    accessToken: token(), refreshToken: 'renewed-refresh', expiresAt: NOW / 1000 + 3600, tokenType: 'bearer',
  });
  assert.equal(Object.getOwnPropertyDescriptor(result, 'session').enumerable, false);
  assert.deepEqual(calls.refresh, [{ refresh_token: 'previous-refresh' }]);
  assert.deepEqual(calls.getUser, [token()]);
  assert.deepEqual(calls.active, [{ sessionId: SID, userId: ID }]);
  assert.deepEqual(calls.profiles, [ID]);
  assert.equal(calls.logout.length, 0);
});

test('missing, non-string and oversized refresh credentials fail before contacting Auth', async () => {
  const { service, calls } = fixture();
  for (const credential of [undefined, null, '', 123, {}, [], 'x'.repeat(4097)]) {
    await assert.rejects(service.refreshSession(credential), hasCode(ERROR_CODES.UNAUTHENTICATED));
  }
  assert.equal(calls.clients, 0);
});

test('refresh provider failures are classified safely without attempting application access', async () => {
  for (const [refreshError, expected] of [
    [{ code: 'refresh_token_not_found' }, ERROR_CODES.UNAUTHENTICATED],
    [{ code: 'refresh_token_already_used' }, ERROR_CODES.UNAUTHENTICATED],
    [{ code: 'session_expired' }, ERROR_CODES.UNAUTHENTICATED],
    [{ status: 429 }, ERROR_CODES.RATE_LIMITED],
    [{ status: 500, message: 'private diagnostic' }, ERROR_CODES.SERVICE_UNAVAILABLE],
  ]) {
    const { service, calls } = fixture({ refreshError });
    await assert.rejects(service.refreshSession('private-refresh'), error => hasCode(expected)(error)
      && !JSON.stringify(error).includes('private diagnostic') && !JSON.stringify(error).includes('private-refresh'));
    assert.equal(calls.getUser.length, 0);
    assert.equal(calls.active.length, 0);
  }
});

test('malformed renewed credentials never become a successful refresh result', async () => {
  const session = { access_token: token(), refresh_token: 'renewed-refresh', token_type: 'bearer', user: { id: ID } };
  for (const refreshResponse of [null, { data: null },
    ...[
      { ...session, access_token: 'invalid' }, { ...session, access_token: token({ exp: NOW / 1000 - 1 }) },
      { ...session, refresh_token: '' }, { ...session, refresh_token: 123 },
      { ...session, refresh_token: 'x'.repeat(4097) }, { ...session, token_type: 'other' },
      { ...session, user: { id: OTHER_ID } },
    ].map(session => ({ data: { session }, error: null })),
  ]) {
    const { service, calls } = fixture({ refreshResponse });
    await assert.rejects(service.refreshSession('private-refresh'), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(calls.active.length, 0);
    assert.equal(calls.profiles.length, 0);
  }
});

test('a renewed token rejected by Auth cannot reach application authorization', async () => {
  for (const options of [{ authError: { code: 'bad_jwt' } }, { user: { id: OTHER_ID, email: 'other@example.com' } }]) {
    const { service, calls } = fixture(options);
    await assert.rejects(service.refreshSession('private-refresh'), hasCode(ERROR_CODES.SERVICE_UNAVAILABLE));
    assert.equal(calls.active.length, 0);
    assert.equal(calls.profiles.length, 0);
  }
});

test('revoked database sessions cannot be renewed for application access', async () => {
  const { service, calls } = fixture({ sessionActive: false });
  await assert.rejects(service.refreshSession('private-refresh'), hasCode(ERROR_CODES.UNAUTHENTICATED));
  assert.equal(calls.profiles.length, 0);
  assert.deepEqual(calls.logout, [{ accessToken: token(), scope: 'local' }]);
});

test('refresh rechecks current roles and deactivation, and discards credentials for denied accounts', async () => {
  const mutable = { ...profile };
  const { service, calls } = fixture({ applicationProfile: mutable });
  assert.equal((await service.refreshSession('first-refresh')).user.role, 'employee');
  mutable.role = 'HR';
  assert.equal((await service.refreshSession('renewed-refresh')).user.role, 'hr');
  mutable.active = false;
  await assert.rejects(service.refreshSession('renewed-refresh'), hasCode(ERROR_CODES.FORBIDDEN));
  assert.deepEqual(calls.logout, [{ accessToken: token(), scope: 'local' }]);
});

test('missing and unsupported profiles are denied during refresh without provisioning a profile', async () => {
  for (const applicationProfile of [null, { ...profile, role: 'Owner' }, { ...profile, id: OTHER_ID }]) {
    const { service, calls } = fixture({ applicationProfile });
    await assert.rejects(service.refreshSession('private-refresh'), hasCode(ERROR_CODES.FORBIDDEN));
    assert.equal(calls.logout.length, 1);
  }
});

test('refresh dependency outages fail closed and keep diagnostics and credentials private', async () => {
  for (const failureOption of ['failRefresh', 'failProvider', 'failDatabase', 'failProfile']) {
    const { service, calls } = fixture({ [failureOption]: new Error('private connection details') });
    await assert.rejects(service.refreshSession('private-refresh'), error => hasCode(ERROR_CODES.SERVICE_UNAVAILABLE)(error)
      && !JSON.stringify(error).includes('private connection details') && !JSON.stringify(error).includes('private-refresh'));
    assert.equal(calls.logout.length, ['failDatabase', 'failProfile'].includes(failureOption) ? 1 : 0);
  }
});

test('failed cleanup does not replace an application denial or expose renewed credentials', async () => {
  for (const options of [{ logoutError: { status: 500 } }, { failLogout: new Error('private cleanup failure') }]) {
    const { service } = fixture({ applicationProfile: { ...profile, active: false }, ...options });
    await assert.rejects(service.refreshSession('private-refresh'), error => hasCode(ERROR_CODES.FORBIDDEN)(error)
      && !JSON.stringify(error).includes('private cleanup failure') && !JSON.stringify(error).includes('renewed-refresh'));
  }
});

test('a renewed token that expires during database checks is withheld and its session is discarded', async () => {
  let reads = 0;
  const { service, calls } = fixture({ clock: () => reads++ < 2 ? NOW : NOW + 3601000 });
  await assert.rejects(service.refreshSession('private-refresh'), hasCode(ERROR_CODES.UNAUTHENTICATED));
  assert.deepEqual(calls.profiles, [ID]);
  assert.equal(calls.logout.length, 1);
});
