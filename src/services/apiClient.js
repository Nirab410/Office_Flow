/**
 * apiClient.js — Optional REST transport boundary for a future backend.
 *
 * The prototype is offline by default and never calls a server. This factory
 * exists so demo repositories can later be swapped for real HTTP calls by
 * configuring VITE_API_BASE_URL, without teaching page components about the
 * transport. No request is made automatically.
 */

/**
 * Build a small JSON HTTP client around a fetch implementation.
 *
 * @param {string} [baseUrl] - API origin; defaults to VITE_API_BASE_URL. When
 *   empty, requests throw instead of silently hitting the frontend origin.
 * @param {typeof fetch} [fetcher] - fetch implementation (injectable for tests).
 * @returns {{ request: Function, get: Function, post: Function, patch: Function, delete: Function }}
 *   A client exposing a generic `request` plus convenience verbs.
 */
export function createApiClient(baseUrl = import.meta.env.VITE_API_BASE_URL ?? '', fetcher = globalThis.fetch) {
  /**
   * Perform one JSON request and unwrap the response.
   *
   * @param {string} path - Path appended to `baseUrl` (leading/trailing slashes tolerated).
   * @param {Object} [options] - Request options.
   * @param {string} [options.method='GET'] - HTTP method.
   * @param {*} [options.body] - JSON-serialisable body; omitted for GET/DELETE.
   * @param {Object} [options.headers] - Extra headers merged over the defaults.
   * @returns {Promise<*|null>} Parsed JSON, or `null` for an empty 204 response.
   * @throws {Error} With a `.status` property when the response is not ok.
   */
  async function request(path, { method = 'GET', body, headers, ...options } = {}) {
    // Fail loudly rather than posting to the frontend's own origin.
    if (!baseUrl) throw new Error('Set VITE_API_BASE_URL before enabling REST API integration.');
    const response = await fetcher(`${baseUrl.replace(/\/$/, '')}/${path.replace(/^\//, '')}`, {
      ...options, method,
      // JSON content type is only added when a body is actually sent.
      headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      // Prefer the server's message, but tolerate non-JSON error payloads.
      let message = `Request failed (${response.status})`;
      try { const payload = await response.json(); message = payload.message || message; } catch { /* Non-JSON error. */ }
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    // 204 No Content has nothing to parse.
    return response.status === 204 ? null : response.json();
  }
  return {
    request,
    get: (path, options) => request(path, { ...options, method: 'GET' }),
    post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
    patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body }),
    delete: (path, options) => request(path, { ...options, method: 'DELETE' }),
  };
}

// Shared singleton; inert until VITE_API_BASE_URL is provided.
export const apiClient = createApiClient();
