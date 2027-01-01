const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const express = require('express');
const { createApp } = require('../app');
const { createSessionRouter } = require('../api/session-router');
const { createLazyAuthenticationService } = require('../api/authentication-service');
const { createLoginService } = require('../auth/login');
const { createSessionService } = require('../auth/sessions');
const { ACCESS_COOKIE, REFRESH_COOKIE } = require('../api/session-cookies');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const userId = 'c90a3573-84fa-45e7-a2a9-ce2775c43868';
const sessionId = '72f1c6c7-1ed2-4c40-9ff8-8d10862f002c';
const publicIdentity = { id: userId, name: 'Ayesha', email: 'ayesha@example.test', role: 'employee', active: true };
const input = { email: ' AYESHA@example.test ', password: ' Aa1! ' };
const diagnostic = 'private-provider-diagnostic';

async function fixture(t, { secureCookies = false, loginLimit = 100, allowedOrigins, overrides = {} } = {}) {
  let clock = Date.UTC(2026, 11, 21, 12);
  const state = { active: true, profile: { id: userId, name: 'Ayesha', role: 'Employee', active: true },
    loginFailure: false, verifyFailure: false, refreshFailure: false, logoutFailure: false };
  const calls = { builds: 0, logins: [], verifications: [], refreshes: [], logouts: [], closes: 0 };
  const issued = new Set();
  let refresh = 'test-refresh-1';
  let generation = 0;
  function issue() {
    const expiresAt = Math.floor(clock / 1000) + 3600;
    const claims = Buffer.from(JSON.stringify({ sub: userId, session_id: sessionId, exp: expiresAt })).toString('base64url');
    // A fixture token, accepted only by this fake Auth provider; production uses Supabase getUser.
    const access = `test.${claims}.fixture${++generation}`;
    issued.add(access);
    return { access_token: access, refresh_token: refresh, expires_at: expiresAt, token_type: 'bearer',
      user: { id: userId, email: publicIdentity.email } };
  }
  const dependencies = {
    now: () => clock,
    profiles: { async findByUserId() { return state.profile; }, async assertEmployeeRole() {}, async ensureEmployeeProfile() {} },
    sessions: { async isActive() { return state.active; } },
    createAuthClient: () => ({ auth: {
      async signInWithPassword(values) {
        calls.logins.push(values);
        if (state.loginFailure) throw new Error(diagnostic);
        if (values.password !== input.password) return { error: { code: 'invalid_credentials' } };
        state.active = true;
        const session = issue();
        return { data: { user: session.user, session } };
      },
      async getUser(token) {
        calls.verifications.push(token);
        if (state.verifyFailure) throw new Error(diagnostic);
        return issued.has(token) ? { data: { user: { id: userId, email: publicIdentity.email } } }
          : { error: { code: 'bad_jwt' } };
      },
      async refreshSession(values) {
        calls.refreshes.push(values);
        if (state.refreshFailure) throw new Error(diagnostic);
        if (!state.active || values.refresh_token !== refresh) return { error: { code: 'refresh_token_not_found' } };
        refresh = `test-refresh-${generation + 1}`;
        return { data: { session: issue() } };
      },
      async signOut() { state.active = false; return {}; },
      admin: { async signOut(token, scope) {
        calls.logouts.push({ token, scope });
        if (state.logoutFailure) throw new Error(diagnostic);
        state.active = false;
        return {};
      } },
    } }),
  };
  const lazy = createLazyAuthenticationService({ now: dependencies.now, buildService() {
    calls.builds++;
    return { ...createLoginService(dependencies), ...createSessionService(dependencies),
      ...overrides, close() { calls.closes++; } };
  } });
  const router = express.Router();
  router.use(createSessionRouter({ authentication: lazy, now: dependencies.now, secureCookies, loginLimit, allowedOrigins }));
  const server = createApp({ apiRouter: router }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await closed;
    await lazy.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const jar = new Map();
  async function request(path, { method = 'POST', body = {}, headers = {}, updateCookies = true } = {}) {
    const response = await fetch(base + '/api/auth/' + path, { method,
      headers: { ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        Cookie: [...jar].map(([key, value]) => `${key}=${value}`).join('; '), ...headers },
      ...(method === 'POST' ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5000) });
    if (updateCookies) for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      const position = pair.indexOf('=');
      const key = pair.slice(0, position);
      const value = pair.slice(position + 1);
      if (!value) jar.delete(key); else jar.set(key, value);
    }
    return response;
  }
  return { state, calls, lazy, jar, request, advance(seconds) { clock += seconds * 1000; } };
}

test('login verifies the password and returns only a database-authorized user plus HttpOnly cookies', async t => {
  const { request, calls, jar } = await fixture(t);
  const response = await request('login', { body: { ...input, id: 'forged', role: 'Admin', active: true } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { user: publicIdentity });
  assert.deepEqual(calls.logins, [{ email: 'ayesha@example.test', password: input.password }]);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.ok(jar.get(ACCESS_COOKIE));
  assert.ok(jar.get(REFRESH_COOKIE));
  for (const cookie of response.headers.getSetCookie()) {
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.doesNotMatch(cookie, /; Secure/);
    assert.doesNotMatch(cookie, /; Domain=/);
  }
});

test('production cookies use Secure and clear with the same host-only paths', async t => {
  const { request } = await fixture(t, { secureCookies: true });
  const login = await request('login', { body: input });
  await login.body.cancel();
  assert.match(login.headers.getSetCookie()[0], /Path=\/api;/);
  assert.match(login.headers.getSetCookie()[1], /Path=\/api\/auth;/);
  for (const cookie of login.headers.getSetCookie()) assert.match(cookie, /; Secure/);
  const logout = await request('logout');
  assert.equal(logout.status, 200);
  for (const cookie of logout.headers.getSetCookie()) {
    assert.match(cookie, /; Secure/);
    assert.match(cookie, /Expires=Thu, 01 Jan 1970/);
  }
});

test('session checks read current database roles and reject a revoked captured access cookie', async t => {
  const { request, state, jar } = await fixture(t);
  await (await request('login', { body: input })).body.cancel();
  const capturedCookie = `${ACCESS_COOKIE}=${jar.get(ACCESS_COOKIE)}`;
  state.profile.role = 'Manager';
  const me = await request('me', { method: 'GET' });
  assert.deepEqual(await me.json(), { user: { ...publicIdentity, role: 'manager' } });
  await (await request('logout')).body.cancel();
  const replay = await request('me', { method: 'GET', headers: { Cookie: capturedCookie } });
  assert.equal(replay.status, 401);
});

test('missing and malformed credentials never initialize Auth/database configuration', async t => {
  const { request, calls } = await fixture(t);
  for (const operation of ['me', 'refresh']) {
    const response = await request(operation, { method: operation === 'me' ? 'GET' : 'POST' });
    assert.equal(response.status, 401);
    await response.body.cancel();
  }
  const invalid = await request('login', { body: {} });
  assert.equal(invalid.status, 400);
  await invalid.body.cancel();
  const logout = await request('logout');
  assert.deepEqual(await logout.json(), { message: 'Signed out.' });
  assert.equal(calls.builds, 0);
});

test('incorrect credentials fail without cookies or disclosing a different public identity', async t => {
  const { request } = await fixture(t);
  const response = await request('login', { body: { ...input, password: 'incorrect' } });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal((await response.json()).error.code, 'UNAUTHENTICATED');
});

test('inactive application profiles cannot establish or retain sessions', async t => {
  const { request, state } = await fixture(t);
  await (await request('login', { body: input })).body.cancel();
  state.profile.active = false;
  const me = await request('me', { method: 'GET' });
  assert.equal(me.status, 403);
  await me.body.cancel();
  const login = await request('login', { body: input });
  assert.equal(login.status, 403);
  assert.equal(login.headers.get('set-cookie'), null);
});

test('expired sessions renew through a refresh cookie and rotate both cookies', async t => {
  const { request, jar, advance, calls } = await fixture(t);
  await (await request('login', { body: input })).body.cancel();
  const previous = new Map(jar);
  advance(3601);
  const expired = await request('me', { method: 'GET' });
  assert.equal(expired.status, 401);
  await expired.body.cancel();
  const renewed = await request('refresh', { body: { refreshToken: 'forged-body-token', role: 'Admin' } });
  assert.equal(renewed.status, 200);
  assert.deepEqual(await renewed.json(), { user: publicIdentity });
  assert.notEqual(jar.get(ACCESS_COOKIE), previous.get(ACCESS_COOKIE));
  assert.notEqual(jar.get(REFRESH_COOKIE), previous.get(REFRESH_COOKIE));
  assert.deepEqual(calls.refreshes, [{ refresh_token: previous.get(REFRESH_COOKIE) }]);
});

test('failed refresh discards invalid cookies while provider outages keep them available for retry', async t => {
  const { request, jar, state } = await fixture(t);
  await (await request('login', { body: input })).body.cancel();
  state.refreshFailure = true;
  const outage = await request('refresh');
  assert.equal(outage.status, 503);
  assert.equal(outage.headers.get('set-cookie'), null);
  assert.equal(JSON.stringify(await outage.json()).includes(diagnostic), false);
  state.refreshFailure = false;
  jar.set(REFRESH_COOKIE, 'invalid-refresh');
  const invalid = await request('refresh');
  assert.equal(invalid.status, 401);
  assert.equal(jar.size, 0);
});

test('logout revokes only the current session and is safe to repeat after cookie clearing', async t => {
  const { request, jar, calls } = await fixture(t);
  await (await request('login', { body: input })).body.cancel();
  const first = await request('logout', { body: { userId: 'forged', scope: 'global' } });
  assert.deepEqual(await first.json(), { message: 'Signed out.' });
  assert.equal(jar.size, 0);
  assert.equal(calls.logouts.length, 1);
  assert.equal(calls.logouts[0].scope, 'local');
  const second = await request('logout');
  assert.deepEqual(await second.json(), { message: 'Signed out.' });
  assert.equal(calls.logouts.length, 1);
});

test('logout after access expiry uses the refresh cookie to revoke the session', async t => {
  const { request, advance, state } = await fixture(t);
  await (await request('login', { body: input })).body.cancel();
  advance(3601);
  const response = await request('logout');
  assert.equal(response.status, 200);
  assert.equal(state.active, false);
});

test('logout failure preserves cookies and cannot claim successful revocation', async t => {
  const { request, jar, state } = await fixture(t);
  await (await request('login', { body: input })).body.cancel();
  state.logoutFailure = true;
  const response = await request('logout');
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(JSON.stringify(await response.json()).includes(diagnostic), false);
  assert.equal(jar.size, 2);
  state.logoutFailure = false;
  assert.equal((await request('logout')).status, 200);
});

for (const action of ['login', 'refresh', 'logout']) {
  test(`${action} rejects cross-site origins and browser form submissions before service calls`, async t => {
    const { request, calls } = await fixture(t);
    for (const headers of [{ Origin: 'https://untrusted.example' }, { Origin: 'null' },
      { 'Sec-Fetch-Site': 'cross-site' }, { 'Content-Type': 'text/plain' }]) {
      const response = await request(action, { body: input, headers });
      assert.equal(response.status, headers['Content-Type'] ? 415 : 403);
      await response.body.cancel();
    }
    assert.equal(calls.builds, 0);
  });
}

test('login rate limiting stops additional provider calls with a retry interval', async t => {
  const { request, calls } = await fixture(t, { loginLimit: 2 });
  for (let i = 0; i < 2; i++) await (await request('login', { body: input })).body.cancel();
  const blocked = await request('login', { body: input });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal(calls.logins.length, 2);
});

test('unexpected provider tokens and user fields cannot leak into the public identity', async t => {
  const { request } = await fixture(t, { overrides: { async verifySession() {
    return { user: { ...publicIdentity, password: diagnostic, session: diagnostic }, accessToken: diagnostic };
  } } });
  await (await request('login', { body: input })).body.cancel();
  const response = await request('me', { method: 'GET' });
  assert.deepEqual(await response.json(), { user: publicIdentity });
});

test('an incomplete private session cannot send partial cookies or a successful login', async t => {
  const { request } = await fixture(t, { overrides: { async login() {
    return { user: publicIdentity, session: { tokenType: 'bearer', accessToken: 'test-access', expiresAt: 1 } };
  } } });
  const response = await request('login', { body: input });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('set-cookie'), null);
});

test('authentication startup, anonymous requests and shutdown leave credential modules unloaded', async () => {
  const lazy = createLazyAuthenticationService();
  await assert.rejects(lazy.login({}), { code: 'VALIDATION_ERROR' });
  await assert.rejects(lazy.verifySession('invalid'), { code: 'UNAUTHENTICATED' });
  await assert.rejects(lazy.refreshSession(undefined), { code: 'UNAUTHENTICATED' });
  assert.deepEqual(await lazy.logout({}), { message: 'Signed out.' });
  await Promise.all([lazy.close(), lazy.close()]);
  assert.equal(require.cache[require.resolve('../config/db')], undefined);
  assert.equal(require.cache[require.resolve('../config/supabase')], undefined);
});
