const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createAuthSessionRepository } = require('../repositories/auth-sessions');

test('session lookup binds both session and user IDs as parameters', async () => {
  let values;
  const sessions = createAuthSessionRepository({ db: { async query(_sql, parameters) {
    values = parameters; return { rows: [{ active: true }] };
  } } });
  assert.equal(await sessions.isActive({ sessionId: 'session-1', userId: 'user-1' }), true);
  assert.deepEqual(values, ['session-1', 'user-1']);
});

test('absent or non-boolean session results fail closed', async () => {
  for (const rows of [[], [{ active: false }], [{ active: null }], [{ active: 'true' }]]) {
    const sessions = createAuthSessionRepository({ db: { async query() { return { rows }; } } });
    assert.equal(await sessions.isActive({ sessionId: 'session-1', userId: 'user-1' }), false);
  }
});

test('database outages propagate instead of being reported as active sessions', async () => {
  const failure = new Error('Database down');
  const sessions = createAuthSessionRepository({ db: { async query() { throw failure; } } });
  await assert.rejects(sessions.isActive({ sessionId: 'session-1', userId: 'user-1' }), error => error === failure);
});
