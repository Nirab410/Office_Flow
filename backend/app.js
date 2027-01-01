const express = require('express');
const cookieParser = require('cookie-parser');
const { notFound, errorHandler } = require('./api/error-handler');

/** Build HTTP handling independently of credentials, database connections and the listening port. */
function createApp({ apiRouter } = {}) {
  if (apiRouter !== undefined && typeof apiRouter !== 'function') {
    throw new TypeError('The API router must be Express middleware.');
  }
  const app = express();
  app.disable('x-powered-by');
  app.set('json escape', true);
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  // Liveness only: this does not claim that Auth or the database is available.
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'officeflow-api' });
  });

  // Future feature routers receive server-created service dependencies.
  if (apiRouter) app.use('/api', apiRouter);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
