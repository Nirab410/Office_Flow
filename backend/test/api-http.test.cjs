const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawn, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { resolve } = require('node:path');
const { test, before, after } = require('node:test');
const express = require('express');
const { createApp } = require('../app');
const { AppError, ERROR_CODES } = require('../lib/app-error');

const backend = resolve(__dirname, '..');
const safeMessage = 'Please check the submitted details.';
const privateDetail = 'private-provider-diagnostic';
let server;
let base;

before(async () => {
  // These fixture routes exist only in this test process, never in server.js.
  const router = express.Router();
  router.post('/echo', (req, res) => res.json({ body: req.body }));
  router.get('/cookies', (req, res) => res.json({ session: req.cookies.session ?? null }));
  router.get('/business-error/:code', (req, _res, next) => {
    const error = new AppError(req.params.code, safeMessage, { email: 'Enter a valid email.' },
      { cause: new Error(privateDetail) });
    error.providerResponse = { diagnostic: privateDetail };
    next(error);
  });
  router.get('/unexpected', () => {
    const error = new Error(privateDetail);
    error.status = 401;
    throw error;
  });
  router.get('/async-error', async () => {
    await Promise.resolve();
    throw new Error(privateDetail);
  });
  router.get('/html-message', () => {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, '<script>example</script>');
  });
  server = createApp({ apiRouter: router }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await closed;
  }
});

async function request(path, options = {}) {
  return fetch(base + path, { ...options, signal: AbortSignal.timeout(5000) });
}

test('health is a public JSON liveness response without caching or framework disclosure', async () => {
  const response = await request('/api/health');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-powered-by'), null);
  assert.deepEqual(await response.json(), { status: 'ok', service: 'officeflow-api' });
});

test('HEAD health responds without a body and unsupported methods remain missing routes', async () => {
  const head = await request('/api/health', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const post = await request('/api/health', { method: 'POST' });
  assert.equal(post.status, 404);
  await post.body.cancel();
});

test('unknown routes return safe JSON without reflecting the URL or query values', async () => {
  const response = await request('/missing?private=do-not-reflect');
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    error: { code: 'NOT_FOUND', message: 'Route not found.', fieldErrors: {} },
  });
});

test('JSON parsing preserves nested fields and Unicode for the service layer', async () => {
  const body = { name: 'Ayesha', description: 'Office \u{1f4bc}', details: { active: true } };
  const response = await request('/api/echo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { body });
});

test('cookie parsing makes request cookies available without needing a secret key', async () => {
  const response = await request('/api/cookies', { headers: { Cookie: 'session=test%20session; another=ignored' } });
  assert.deepEqual(await response.json(), { session: 'test session' });
  const empty = await request('/api/cookies');
  assert.deepEqual(await empty.json(), { session: null });
});

test('malformed JSON returns 400 without body text, parser stack or internal diagnostics', async () => {
  const response = await request('/api/echo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"do-not-reflect",',
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, 'VALIDATION_ERROR');
  assert.equal(JSON.stringify(body).includes('do-not-reflect'), false);
  assert.equal(Object.hasOwn(body.error, 'stack'), false);
});

test('JSON scalars fail the parser object/array requirement', async () => {
  const response = await request('/api/echo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '"a scalar"',
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
});

test('a body above the shared 64 KB limit returns a safe 413 response', async () => {
  const response = await request('/api/echo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(65536) }),
  });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), {
    error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body must not exceed 64 KB.', fieldErrors: {} },
  });
});

for (const headers of [
  { 'Content-Type': 'application/json; charset=iso-8859-1' },
  { 'Content-Type': 'application/json', 'Content-Encoding': 'unsupported' },
]) {
  test(`unsupported request encoding returns JSON 415: ${JSON.stringify(headers)}`, async () => {
    const response = await request('/api/echo', { method: 'POST', headers, body: '{}' });
    assert.equal(response.status, 415);
    assert.equal((await response.json()).error.code, 'UNSUPPORTED_MEDIA_TYPE');
  });
}

for (const [code, status] of Object.entries({
  VALIDATION_ERROR: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404,
  CONFLICT: 409, RATE_LIMITED: 429, SERVICE_UNAVAILABLE: 503,
})) {
  test(`${code} maps to HTTP ${status} using only allowlisted public error fields`, async () => {
    const response = await request('/api/business-error/' + code);
    assert.equal(response.status, status);
    const body = await response.json();
    assert.deepEqual(body, { error: { code, message: safeMessage, fieldErrors: { email: 'Enter a valid email.' } } });
    assert.equal(JSON.stringify(body).includes(privateDetail), false);
  });
}

for (const path of ['/api/business-error/UNRECOGNIZED', '/api/unexpected', '/api/async-error']) {
  test(`${path} fails with a generic 500 instead of leaking or trusting unexpected error fields`, async () => {
    const response = await request(path);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred. Please try again later.', fieldErrors: {} },
    });
  });
}

test('public error JSON escapes HTML characters while preserving its parsed message', async () => {
  const response = await request('/api/html-message');
  const text = await response.text();
  assert.equal(text.includes('<script>'), false);
  assert.equal(JSON.parse(text).error.message, '<script>example</script>');
});

test('the actual server entry point starts, serves health and exits cleanly on SIGTERM', { timeout: 10000 }, async t => {
  const child = spawn(process.execPath, [resolve(backend, 'server.js')], {
    cwd: backend, env: { ...process.env, API_PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  const ended = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  t.after(() => lines.close());
  const [line] = await Promise.race([
    once(lines, 'line'),
    ended.then(([code]) => { throw new Error(`API exited before starting: ${code}`); }),
  ]);
  assert.match(line, /^OfficeFlow API listening at http:\/\/127\.0\.0\.1:\d+$/);
  const address = line.split(' at ')[1];
  const response = await fetch(address + '/api/health', { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).service, 'officeflow-api');
  // The real task route is mounted, but anonymous requests cannot load credentials.
  const tasks = await fetch(address + '/api/tasks', { signal: AbortSignal.timeout(5000) });
  assert.equal(tasks.status, 401);
  assert.equal((await tasks.json()).error.code, 'UNAUTHENTICATED');
  const assignees = await fetch(address + '/api/tasks/assignees', { signal: AbortSignal.timeout(5000) });
  assert.equal(assignees.status, 401);
  assert.equal((await assignees.json()).error.code, 'UNAUTHENTICATED');
  for (const path of ['/api/leaves', '/api/leaves/balances', '/api/rooms', '/api/room-bookings']) {
    const leave = await fetch(address + path, { signal: AbortSignal.timeout(5000) });
    assert.equal(leave.status, 401);
    assert.equal((await leave.json()).error.code, 'UNAUTHENTICATED');
  }
  child.kill('SIGTERM');
  assert.deepEqual(await ended, [0, null]);
});

test('invalid API_PORT stops startup with a safe actionable message', () => {
  const result = spawnSync(process.execPath, [resolve(backend, 'server.js')], {
    cwd: backend, env: { ...process.env, API_PORT: 'invalid-setting' }, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /API_PORT must be a whole number from 0 to 65535/);
  assert.equal(result.stderr.includes('invalid-setting'), false);
  assert.equal(result.stdout, '');
});

test('an occupied API port exits with guidance instead of an unhandled server error', () => {
  const result = spawnSync(process.execPath, [resolve(backend, 'server.js')], {
    cwd: backend, env: { ...process.env, API_PORT: String(server.address().port) }, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /API port is already in use/);
  assert.equal(result.stderr.includes('node:events'), false);
});
