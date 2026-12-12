const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createClient } = require('@supabase/supabase-js');
const { createSupabaseAuthClient } = require('../config/supabase');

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
