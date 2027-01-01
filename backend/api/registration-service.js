const { createLazyAuthenticationService } = require('./authentication-service');

function createLazyRegistrationService(options) {
  const { register, close } = createLazyAuthenticationService(options);
  return { register, close };
}

module.exports = { createLazyRegistrationService };
