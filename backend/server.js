const { createApp } = require('./app');
const { createRegistrationRouter } = require('./api/registration-router');
const express = require('express');
const { createLazyAuthenticationService } = require('./api/authentication-service');
const { createSessionRouter } = require('./api/session-router');
const { createTaskApiService } = require('./api/task-service');
const { createTaskRouter } = require('./api/task-router');
const { createLeaveApiService } = require('./api/leave-service');
const { createLeaveRouter } = require('./api/leave-router');
const { createRoomApiService } = require('./api/room-service');
const { createRoomRouter } = require('./api/room-router');

function parseApiPort(value) {
  if (value === undefined) return 3001;
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,4})$/.test(value) || Number(value) > 65535) {
    throw new Error('API_PORT must be a whole number from 0 to 65535.');
  }
  return Number(value);
}

function main() {
  let port;
  try { port = parseApiPort(process.env.API_PORT); }
  catch {
    console.error('Unable to start OfficeFlow API. API_PORT must be a whole number from 0 to 65535.');
    process.exitCode = 1;
    return;
  }
  const authentication = createLazyAuthenticationService();
  let server;
  try {
    const apiRouter = express.Router();
    apiRouter.use(createRegistrationRouter({ registration: authentication }));
    apiRouter.use(createSessionRouter({ authentication }));
    apiRouter.use(createTaskRouter({ tasks: createTaskApiService({ sessions: authentication }) }));
    apiRouter.use(createLeaveRouter({ leaves: createLeaveApiService({ sessions: authentication }) }));
    apiRouter.use(createRoomRouter({ rooms: createRoomApiService({ sessions: authentication }) }));
    server = createApp({ apiRouter }).listen(port, '127.0.0.1');
  } catch {
    console.error('Unable to start OfficeFlow API. Check the local server configuration.');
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
      process.exit(1);
    }, 5000);
    timer.unref();
    server.close(async error => {
      if (error) process.exitCode = 1;
      try { await authentication.close(); }
      catch { process.exitCode = 1; }
      clearTimeout(timer);
    });
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (require.main === module) main();

module.exports = { parseApiPort };
