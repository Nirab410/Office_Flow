const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createClient } = require('@supabase/supabase-js');
const { createSupabaseAuthClient } = require('../config/supabase');
const { createSessionService } = require('../auth/sessions');

test('the pinned SDK sends the user JWT and publishable key for local logout without a secret key', async () => {
  let request;
  const client = createSupabaseAuthClient({
    env: { SUPABASE_URL: 'https://officeflow-test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' },
    clientFactory: (url, key, options) => createClient(url, key, { ...options, global: {
      fetch: async (url, init) => { request = { url, init }; return new Response(null, { status: 204 }); },
    } }),
  });
  const result = await client.auth.admin.signOut('fixture-user-jwt', 'local');
  assert.equal(result.error, null);
  const url = new URL(request.url);
  assert.equal(url.pathname, '/auth/v1/logout');
  assert.equal(url.searchParams.get('scope'), 'local');
  const headers = new Headers(request.init.headers);
  assert.equal(headers.get('authorization'), 'Bearer fixture-user-jwt');
  assert.equal(headers.get('apikey'), 'sb_publishable_test');
});

test('session refresh uses the pinned SDK token exchange and verifies the renewed JWT without network access', async () => {
  const id = 'df350f34-70d2-438c-85fa-212c53b6039a';
  const sessionId = '4eb8e251-452e-4c63-977d-99b928f82136';
  const now = Date.now();
  const exp = Math.floor(now / 1000) + 3600;
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const accessToken = `${encode({ alg: 'HS256' })}.${encode({ sub: id, session_id: sessionId, exp })}.test-signature`;
  const user = { id, email: 'ayesha@example.com' };
  const requests = [];
  const service = createSessionService({
    now: () => now,
    createAuthClient: () => createSupabaseAuthClient({
      env: { SUPABASE_URL: 'https://officeflow-test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' },
      clientFactory: (url, key, options) => createClient(url, key, { ...options, global: {
        fetch: async (url, init) => {
          const path = new URL(url).pathname;
          requests.push({ url, init });
          assert.ok(['/auth/v1/token', '/auth/v1/user'].includes(path));
          return new Response(JSON.stringify(path === '/auth/v1/token' ? {
            access_token: accessToken, refresh_token: 'rotated-refresh', token_type: 'bearer', expires_in: 3600, user,
          } : user), { status: 200, headers: { 'Content-Type': 'application/json' } });
        },
      } }),
    }),
    profiles: { async findByUserId() { return { id, name: 'Ayesha', role: 'Employee', active: true }; } },
    sessions: { async isActive(identity) {
      assert.deepEqual(identity, { sessionId, userId: id });
      return true;
    } },
  });
  const result = await service.refreshSession('previous-refresh');
  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[0].url).searchParams.get('grant_type'), 'refresh_token');
  assert.deepEqual(JSON.parse(requests[0].init.body), { refresh_token: 'previous-refresh' });
  assert.equal(new Headers(requests[0].init.headers).get('apikey'), 'sb_publishable_test');
  assert.equal(new Headers(requests[1].init.headers).get('authorization'), `Bearer ${accessToken}`);
  assert.deepEqual(result.session, { accessToken, refreshToken: 'rotated-refresh', expiresAt: exp, tokenType: 'bearer' });
  assert.deepEqual(Object.keys(result), ['user']);
});
