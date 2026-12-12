/** Keep tokens available to the server's cookie handler, outside public JSON. */
function withPrivateSession(user, session) {
  const result = { user };
  Object.defineProperty(result, 'session', { value: session });
  return result;
}

module.exports = { withPrivateSession };
