/**
 * apiClient.test.js — Tests for the optional REST adapter's URL building, headers and error handling.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from './apiClient.js';

describe('future REST API adapter', () => {
  it('uses configured base URL and serializes JSON requests', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ id: 'new' }) });
    const api = createApiClient('https://api.example.test/v1/', fetcher);
    await expect(api.post('/tasks', { title: 'Review' })).resolves.toEqual({ id: 'new' });
    expect(fetcher).toHaveBeenCalledWith('https://api.example.test/v1/tasks', expect.objectContaining({ method: 'POST', body: JSON.stringify({ title: 'Review' }), headers: expect.objectContaining({ 'Content-Type': 'application/json' }) }));
  });
  it('does not make accidental requests without API configuration', async () => {
    const fetcher = vi.fn();
    await expect(createApiClient('', fetcher).get('/tasks')).rejects.toThrow(/VITE_API_BASE_URL/);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('handles empty success and propagates API errors', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, status: 204 }).mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ message: 'Forbidden' }) });
    const api = createApiClient('/api', fetcher);
    await expect(api.delete('/tasks/one')).resolves.toBeNull();
    await expect(api.get('/users')).rejects.toThrow('Forbidden');
  });
});
