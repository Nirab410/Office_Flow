const { createApp } = require('./app');

function parseApiPort(value) {
  if (value === undefined) return 3001;
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,4})$/.test(value) || Number(value) > 65535) {
    throw new Error('API_PORT must be a whole number from 0 to 65535.');
  }
  return Number(value);
}

function main() {
  let server;
  try {
    // Shell environment only at this checkpoint; no .env or database modules are loaded.
    server = createApp().listen(parseApiPort(process.env.API_PORT), '127.0.0.1');
  } catch {
    console.error('Unable to start OfficeFlow API. API_PORT must be a whole number from 0 to 65535.');
    process.exitCode = 1;
    return;
  }

  server.once('listening', () => {
    console.log(`OfficeFlow API listening at http://127.0.0.1:${server.address().port}`);
  });
  server.once('error', error => {
    console.error(error.code === 'EADDRINUSE'
      ? 'The API port is already in use. Stop the other server or choose a different API_PORT.'
      : 'Unable to start OfficeFlow API. Check the local server configuration.');
    process.exitCode = 1;
  });

  let closing = false;
  function shutdown() {
    if (closing) return;
    closing = true;
    const timer = setTimeout(() => {
      server.closeAllConnections();
      process.exitCode = 1;
    }, 5000);
    timer.unref();
    server.close(error => {
      clearTimeout(timer);
      if (error) process.exitCode = 1;
    });
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (require.main === module) main();

module.exports = { parseApiPort };
