const { AppError, ERROR_CODES } = require('../lib/app-error');

const STATUS_BY_CODE = Object.freeze({
  [ERROR_CODES.VALIDATION_ERROR]: 400,
  [ERROR_CODES.UNAUTHENTICATED]: 401,
  [ERROR_CODES.FORBIDDEN]: 403,
  [ERROR_CODES.NOT_FOUND]: 404,
  [ERROR_CODES.CONFLICT]: 409,
  [ERROR_CODES.RATE_LIMITED]: 429,
  [ERROR_CODES.SERVICE_UNAVAILABLE]: 503,
});

function sendError(res, status, code, message, fieldErrors = {}) {
  return res.status(status).json({ error: { code, message, fieldErrors } });
}

function notFound(_req, res) {
  return sendError(res, 404, ERROR_CODES.NOT_FOUND, 'Route not found.');
}

/** Only known business errors and recognized JSON-parser errors become public details. */
function errorHandler(error, _req, res, next) {
  if (res.headersSent) return next(error);

  if (error instanceof AppError && Object.hasOwn(STATUS_BY_CODE, error.code)) {
    return sendError(res, STATUS_BY_CODE[error.code], error.code, error.message, error.fieldErrors);
  }
  if (error?.type === 'entity.parse.failed' && error.status === 400) {
    return sendError(res, 400, ERROR_CODES.VALIDATION_ERROR,
      'Request body must contain a valid JSON object or array.');
  }
  if (error?.type === 'entity.too.large' && error.status === 413) {
    return sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body must not exceed 64 KB.');
  }
  if (['encoding.unsupported', 'charset.unsupported'].includes(error?.type) && error.status === 415) {
    return sendError(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Use UTF-8 JSON with a supported content encoding.');
  }
  return sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred. Please try again later.');
}

module.exports = { notFound, errorHandler };
