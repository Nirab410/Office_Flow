const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSupabaseAuthClient } = require('../config/supabase');

const env = { SUPABASE_URL: 'https://officeflow-test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' };
const jwt = role => `header.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.signature`;

test('clients disable browser storage, URL sessions and automatic refresh', () => {
  const clients = [];
  function clientFactory(url, key, options) { const client = { url, key, options }; clients.push(client); return client; }
  const first = createSupabaseAuthClient({ env, clientFactory });
  const second = createSupabaseAuthClient({ env, clientFactory });
  assert.notEqual(first, second);
  assert.equal(clients.length, 2);
  assert.deepEqual(first.options.auth, { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
});

test('the pinned SDK can construct an isolated Node auth client without network requests', () => {
  const client = createSupabaseAuthClient({ env });
  assert.equal(typeof client.auth.signUp, 'function');
});

test('legacy anon keys are supported without treating the decoded payload as user authorization', () => {
  const key = jwt('anon');
  const result = createSupabaseAuthClient({ env: { SUPABASE_URL: env.SUPABASE_URL, SUPABASE_ANON_KEY: key },
    clientFactory: (_url, passedKey) => passedKey });
  assert.equal(result, key);
});

for (const url of [undefined, '', 'invalid', 'http://example.com', 'https://name:password@example.com',
  'https://example.com/auth/v1', 'https://example.com/?key=secret', 'https://example.com/#secret']) {
  test(`rejects an invalid project URL: ${String(url)}`, () => {
    assert.throws(() => createSupabaseAuthClient({ env: { ...env, SUPABASE_URL: url } }));
  });
}

for (const key of [undefined, '', 'your_publishable_key', 'sb_secret_private-value', jwt('service_role')]) {
  test('rejects missing or inappropriate keys without echoing them', () => {
    assert.throws(() => createSupabaseAuthClient({ env: { ...env, SUPABASE_PUBLISHABLE_KEY: key } }), error =>
      !key || !error.message.includes(key));
  });
}
