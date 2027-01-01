/** JSON transport for optional REST repositories and the explicit same-origin signup flow. */
export class ApiError extends Error {
  constructor(message, { code = 'REQUEST_FAILED', status = 0, fieldErrors = {} } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

export function createApiClient(baseUrl = import.meta.env.VITE_API_BASE_URL ?? '', fetcher = globalThis.fetch) {
  async function request(path, { method = 'GET', body, headers, ...options } = {}) {
    if (!baseUrl) throw new Error('Set VITE_API_BASE_URL before enabling REST API integration.');
    let response;
    try {
      response = await fetcher(`${baseUrl.replace(/\/$/, '')}/${path.replace(/^\//, '')}`, {
        credentials: 'same-origin', ...options, method,
        headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw new ApiError('Could not reach the server. Please try again.', { code: 'NETWORK_ERROR' });
    }
    if (response.ok && response.status === 204) return null;
    let result;
    try { result = await response.json(); }
    catch { throw new ApiError('We could not confirm the result. Please try again.', { code: 'INVALID_RESPONSE', status: response.status }); }
    if (!response.ok) {
      const error = result?.error ?? result;
      const fields = error?.fieldErrors;
      const fieldErrors = fields && typeof fields === 'object' && !Array.isArray(fields)
        ? Object.fromEntries(Object.entries(fields).filter(([, value]) => typeof value === 'string')) : {};
      throw new ApiError(typeof error?.message === 'string' ? error.message : `Request failed (${response.status})`, {
        code: typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED', status: response.status, fieldErrors,
      });
    }
    return result;
  }
  return {
    request,
    get: (path, options) => request(path, { ...options, method: 'GET' }),
    post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
    patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body }),
    delete: (path, options) => request(path, { ...options, method: 'DELETE' }),
  };
}

// Existing repositories stay inert until explicitly configured.
export const apiClient = createApiClient();

// Signup deliberately uses Vite's same-origin /api proxy; no frontend credentials/config are required.
export function postJson(path, data) {
  return createApiClient('/api').post(path, data);
}
