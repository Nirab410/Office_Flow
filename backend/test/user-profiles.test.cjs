const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createUserProfileRepository } = require('../repositories/user-profiles');

test('the registration readiness check fails when the required role is absent', async () => {
  const profiles = createUserProfileRepository({ db: { async query() { return { rows: [] }; } } });
  await assert.rejects(profiles.assertEmployeeRole(), /Employee role/);
});

test('the role is looked up by its name rather than assuming a fixed database ID', async () => {
  let parameters;
  const profiles = createUserProfileRepository({ db: { async query(_sql, values) {
    parameters = values; return { rows: [{ id: 42 }] };
  } } });
  await profiles.assertEmployeeRole();
  assert.deepEqual(parameters, ['Employee']);
});

test('profile values are bound as parameters and passwords never enter a profile query', async () => {
  const details = { userId: 'df350f34-70d2-438c-85fa-212c53b6039a', email: 'ayesha@example.com', name: "Ayesha'; DELETE FROM app_users; --" };
  let captured;
  const profiles = createUserProfileRepository({ db: { async query(sql, values) {
    captured = { sql, values }; return { rowCount: 1 };
  } } });
  assert.equal(await profiles.ensureEmployeeProfile({ ...details, password: 'must-not-be-used' }), true);
  assert.deepEqual(captured.values, [details.userId, details.email, details.name]);
  assert.equal(captured.sql.includes(details.name), false);
  assert.equal(captured.sql.includes('must-not-be-used'), false);
});

test('a missing identity or an existing profile does not claim a new profile was created', async () => {
  const profiles = createUserProfileRepository({ db: { async query() { return { rowCount: 0 }; } } });
  assert.equal(await profiles.ensureEmployeeProfile({ userId: 'missing', email: 'a@example.com', name: 'Ayesha' }), false);
});

test('database failures propagate to the service for safe handling', async () => {
  const failure = new Error('Database down');
  const profiles = createUserProfileRepository({ db: { async query() { throw failure; } } });
  await assert.rejects(profiles.assertEmployeeRole(), error => error === failure);
  await assert.rejects(profiles.ensureEmployeeProfile({}), error => error === failure);
  await assert.rejects(profiles.findByUserId('missing'), error => error === failure);
});

test('profile lookup binds the verified ID and returns the database role and active flag', async () => {
  const userId = 'df350f34-70d2-438c-85fa-212c53b6039a';
  const row = { id: userId, name: 'Ayesha', role: 'HR', active: false };
  let values;
  const profiles = createUserProfileRepository({ db: { async query(_sql, parameters) {
    values = parameters; return { rows: [row] };
  } } });
  assert.deepEqual(await profiles.findByUserId(userId), row);
  assert.deepEqual(values, [userId]);
});

test('profile lookup returns null when the application profile is missing', async () => {
  const profiles = createUserProfileRepository({ db: { async query() { return { rows: [] }; } } });
  assert.equal(await profiles.findByUserId('missing'), null);
});
