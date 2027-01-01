const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createApp } = require('../app');
const { createRegistrationRouter } = require('../api/registration-router');
const { createLazyRegistrationService } = require('../api/registration-service');
const { createRegistrationService } = require('../auth/registration');

const userId = 'c90a3573-84fa-45e7-a2a9-ce2775c43868';
const input = { name: '  Ayesha  ', email: '  AYESHA@example.test  ', password: ' Aa1! ' };
const secret = 'private-provider-response';

async function fixture(t, { providerError, providerThrows, profileThrows, buildThrows,
  registration: supplied, limit = 100 } = {}) {
  const calls = { builds: 0, signups: [], profiles: [], closes: 0, roleChecks: 0 };
  const service = createRegistrationService({
    createAuthClient: () => ({ auth: { async signUp(values) {
      calls.signups.push(values);
      if (providerThrows) throw new Error(secret);
      if (providerError) return { error: providerError };
      return { data: { user: { id: userId }, session: { access_token: secret, refresh_token: secret } } };
    } } }),
    profiles: {
      async assertEmployeeRole() { calls.roleChecks++; },
      async ensureEmployeeProfile(values) {
        if (profileThrows) throw new Error(secret);
        calls.profiles.push(values);
      },
    },
  });
  const lazy = createLazyRegistrationService({ buildService() {
    calls.builds++;
    if (buildThrows) throw new Error(secret);
    return { register: service.register, close() { calls.closes++; } };
  } });
  const router = createRegistrationRouter({ registration: supplied ?? lazy, limit });
  const server = createApp({ apiRouter: router }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await closed;
    await lazy.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function send(body = input, headers = {}) {
    return fetch(base + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
  }
  return { calls, lazy, send, base };
}

test('HTTP registration validates, preserves passwords and provisions only the verified Employee identity', async t => {
  const { calls, send } = await fixture(t);
  const response = await send({ ...input, role: 'Admin', is_active: true, id: 'forged', reviewedBy: 'forged' });
  assert.equal(response.status, 202);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json();
  assert.deepEqual(Object.keys(result), ['message']);
  assert.match(result.message, /Registration request received/);
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.deepEqual(calls.signups, [{ email: 'ayesha@example.test', password: input.password,
    options: { data: { full_name: 'Ayesha' } } }]);
  assert.deepEqual(calls.profiles, [{ userId, email: 'ayesha@example.test', name: 'Ayesha' }]);
  assert.equal(calls.roleChecks, 1);
});

for (const code of ['user_already_exists', 'email_exists']) {
  test(`${code} and new signup have identical public 202 responses`, async t => {
    const normal = await fixture(t);
    const duplicate = await fixture(t, { providerError: { code } });
    const first = await normal.send();
    const second = await duplicate.send();
    assert.equal(first.status, second.status);
    assert.deepEqual(await first.json(), await second.json());
    assert.equal(duplicate.calls.profiles.length, 0);
  });
}

test('invalid forms return field errors before initializing database/Auth configuration', async t => {
  const { send, calls } = await fixture(t);
  const response = await send({ name: '', email: 'invalid', password: 'short-secret' });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.deepEqual(Object.keys(body.error.fieldErrors).sort(), ['email', 'name', 'password']);
  assert.equal(JSON.stringify(body).includes('short-secret'), false);
  assert.equal(calls.builds, 0);
});

test('the HTTP endpoint enforces every new password rule before loading credentials', async t => {
  const { send, calls } = await fixture(t);
  for (const password of ['Ab1!x', 'Abcdef1234!', 'abcdef1!', 'ABCDEF1!', 'Abcdef!', 'Abcdef1']) {
    const response = await send({ ...input, password });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
  }
  assert.equal(calls.builds, 0);
});

test('both six and ten character passwords can reach the registration service', async t => {
  const { send, calls } = await fixture(t);
  for (const password of ['Abc1!x', 'Abcdef12!?']) {
    const response = await send({ ...input, password });
    assert.equal(response.status, 202);
    await response.body.cancel();
  }
  assert.equal(calls.signups.length, 2);
});

test('arrays cannot become signup details or initialize dependencies', async t => {
  const { send, calls } = await fixture(t);
  const response = await send([]);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
  assert.equal(calls.builds, 0);
});

test('registration requires JSON and rejects browser form/text payloads before dependencies', async t => {
  const { send, calls } = await fixture(t);
  const response = await send(input, { 'Content-Type': 'text/plain' });
  assert.equal(response.status, 415);
  assert.equal((await response.json()).error.code, 'UNSUPPORTED_MEDIA_TYPE');
  assert.equal(calls.builds, 0);
});

for (const headers of [{ Origin: 'https://untrusted.example' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
  test(`untrusted browser origin is denied before Auth calls: ${JSON.stringify(headers)}`, async t => {
    const { send, calls } = await fixture(t);
    const response = await send(input, headers);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, 'FORBIDDEN');
    assert.equal(calls.builds, 0);
  });
}

test('both documented local frontend origins can submit while sharing a single service', async t => {
  const { send, calls } = await fixture(t);
  for (const Origin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
    const response = await send(input, { Origin });
    assert.equal(response.status, 202);
    await response.body.cancel();
  }
  assert.equal(calls.builds, 1);
  assert.equal(calls.signups.length, 2);
});

test('per-IP rate limiting stops additional provider calls and supplies a retry interval', async t => {
  const { send, calls } = await fixture(t, { limit: 2 });
  for (let i = 0; i < 2; i++) {
    const response = await send();
    assert.equal(response.status, 202);
    await response.body.cancel();
  }
  const blocked = await send();
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal((await blocked.json()).error.code, 'RATE_LIMITED');
  assert.equal(calls.signups.length, 2);
});

for (const [error, status, code] of [
  [{ code: 'weak_password' }, 400, 'VALIDATION_ERROR'],
  [{ code: 'signup_disabled' }, 403, 'FORBIDDEN'],
  [{ status: 429 }, 429, 'RATE_LIMITED'],
  [{ code: 'unexpected_failure', message: secret }, 503, 'SERVICE_UNAVAILABLE'],
]) {
  test(`provider errors retain the public ${code}/${status} contract`, async t => {
    const { send } = await fixture(t, { providerError: error });
    const response = await send();
    assert.equal(response.status, status);
    const body = await response.json();
    assert.equal(body.error.code, code);
    assert.equal(JSON.stringify(body).includes(secret), false);
  });
}

for (const failure of ['providerThrows', 'profileThrows', 'buildThrows']) {
  test(`${failure} cannot report successful registration or expose private diagnostics`, async t => {
    const { send } = await fixture(t, { [failure]: true });
    const response = await send();
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.error.code, 'SERVICE_UNAVAILABLE');
    assert.equal(JSON.stringify(body).includes(secret), false);
  });
}

test('the HTTP response allowlist also discards unexpected service tokens and records', async t => {
  const { send } = await fixture(t, { registration: { async register() {
    return { message: 'Registration request received.', session: { token: secret }, user: { id: secret } };
  } } });
  const response = await send();
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { message: 'Registration request received.' });
  assert.equal(response.headers.get('set-cookie'), null);
});

test('an incomplete service result cannot become an empty successful HTTP response', async t => {
  const { send } = await fixture(t, { registration: { async register() { return { user: secret }; } } });
  const response = await send();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'SERVICE_UNAVAILABLE');
});

test('default lazy construction and invalid input do not load credential-reading modules', async () => {
  const lazy = createLazyRegistrationService();
  await assert.rejects(lazy.register({}), { code: 'VALIDATION_ERROR' });
  await lazy.close();
  assert.equal(require.cache[require.resolve('../config/db')], undefined);
  assert.equal(require.cache[require.resolve('../config/supabase')], undefined);
});

test('shutdown closes initialized dependencies once and prevents reopening the service', async () => {
  let closes = 0;
  const lazy = createLazyRegistrationService({ buildService: () => ({
    async register() { return { message: 'Accepted.' }; }, close() { closes++; },
  }) });
  await lazy.register(input);
  await Promise.all([lazy.close(), lazy.close()]);
  assert.equal(closes, 1);
  await assert.rejects(lazy.register(input), { code: 'SERVICE_UNAVAILABLE' });
});
