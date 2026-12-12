/** Business errors that the API layer can translate into HTTP responses. */
const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
});

class AppError extends Error {
  constructor(code, message, fieldErrors = {}, options) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
    this.fieldErrors = { ...fieldErrors };
  }
}

module.exports = { AppError, ERROR_CODES };
