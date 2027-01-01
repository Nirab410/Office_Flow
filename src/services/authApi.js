import { ApiError, createApiClient } from './apiClient.js';

function readUser(result) {
  const user = result?.user;
  if (!user || typeof user.id !== 'string' || !user.id || typeof user.name !== 'string' || !user.name
    || typeof user.email !== 'string' || !user.email || user.active !== true
    || !['employee', 'manager', 'hr', 'admin'].includes(user.role)) {
    throw new ApiError('We could not confirm your account. Please try again.', { code: 'INVALID_RESPONSE' });
  }
  return { id: user.id, name: user.name, email: user.email, role: user.role, active: true };
}

/** Tokens stay in HttpOnly cookies; only the server's public identity enters React. */
export function createAuthApi(client = createApiClient('/api')) {
  let queue = Promise.resolve();
  let pendingSession;
  function serial(operation) {
    const result = queue.then(operation, operation);
    queue = result.catch(() => {});
    return result;
  }
  async function request(method, path, body) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      return await client.request(`/auth/${path}`, { method, body, signal: controller.signal });
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new ApiError('The server took too long to respond. Please try again.', { code: 'TIMEOUT' });
      }
      throw error;
    } finally { clearTimeout(timeout); }
  }
  return {
    login({ email, password }) {
      return serial(async () => readUser(await request('POST', 'login', { email, password })));
    },
    loadSession() {
      pendingSession ??= serial(async () => {
        try { return readUser(await request('GET', 'me')); }
        catch (error) {
          if (error.status === 403) return null;
          if (error.status !== 401) throw error;
        }
        try { return readUser(await request('POST', 'refresh', {})); }
        catch (error) {
          if ([401, 403].includes(error.status)) return null;
          throw error;
        }
      }).finally(() => { pendingSession = undefined; });
      return pendingSession;
    },
    logout() { return serial(() => request('POST', 'logout', {})); },
  };
}

export const authApi = createAuthApi();
