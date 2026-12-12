/** Business errors that the API layer can translate into HTTP responses. */
const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
});

class AppError extends Error {
  constructor(code, message, fieldErrors = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.fieldErrors = { ...fieldErrors };
  }
}

module.exports = { AppError, ERROR_CODES };
