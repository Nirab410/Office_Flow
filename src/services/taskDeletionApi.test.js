import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './apiClient.js';
import { createTaskApi } from './taskApi.js';

const ID = '00000000-0000-4000-8000-000000000010';
const OTHER = '00000000-0000-4000-8000-000000000001';
const manager = { id: ID, role: 'manager', active: true };
function fixture({ identity = manager, result = { message: 'Task deleted.', taskId: 41 }, failure } = {}) {
  const remove = failure ? vi.fn().mockRejectedValue(failure) : vi.fn().mockResolvedValue(result);
  const loadSession = vi.fn().mockResolvedValue(identity);
  return { remove, loadSession, api: createTaskApi({ client: { delete: remove }, authentication: { loadSession } }) };
}
afterEach(() => vi.useRealTimers());

describe('task deletion transport', () => {
  it('checks the current session, then sends one same-origin DELETE with empty JSON', async () => {
    const events = [];
    const loadSession = vi.fn(async () => { events.push('session'); return manager; });
    const fetcher = vi.fn(async () => {
      events.push('delete');
      return new Response(JSON.stringify({ message: 'Task deleted.', taskId: 41, internal: 'private' }), { status: 200 });
    });
    const api = createTaskApi({ client: createApiClient('/api', fetcher), authentication: { loadSession } });
    expect(await api.deleteTask(41, { expectedUserId: ID, role: 'admin' })).toEqual({ message: 'Task deleted.', taskId: 41 });
    expect(events).toEqual(['session', 'delete']);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/tasks/41', expect.objectContaining({
      method: 'DELETE', body: '{}', credentials: 'same-origin', signal: expect.any(AbortSignal),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    }));
  });

  it.each([null, { ...manager, id: OTHER }, { ...manager, role: 'employee' }, { ...manager, role: 'hr' }])
  ('does not delete when the account or management role no longer matches', async identity => {
    const { api, remove } = fixture({ identity });
    await expect(api.deleteTask(41, { expectedUserId: ID })).rejects.toMatchObject({ outcomeUnknown: false });
    expect(remove).not.toHaveBeenCalled();
  });

  it('allows an administrator to delete through the same endpoint', async () => {
    const { api, remove } = fixture({ identity: { ...manager, role: 'admin' } });
    await api.deleteTask(41);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('does not write during an authentication outage or with an invalid task ID', async () => {
    const { api, remove, loadSession } = fixture();
    loadSession.mockRejectedValueOnce(new ApiError('Auth unavailable.', { status: 503 }));
    await expect(api.deleteTask(41)).rejects.toMatchObject({ status: 503, outcomeUnknown: false });
    for (const id of [0, '41', 2147483648]) {
      await expect(api.deleteTask(id)).rejects.toMatchObject({ status: 400, outcomeUnknown: false });
    }
    expect(remove).not.toHaveBeenCalled();
  });

  it.each([400, 401, 403, 404, 409, 429])('does not renew/replay a rejected DELETE with HTTP %s', async status => {
    const { api, remove, loadSession } = fixture({ failure: new ApiError('Please check the task.', { status }) });
    await expect(api.deleteTask(41)).rejects.toMatchObject({ status, outcomeUnknown: false });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it.each([new ApiError('Offline.', { code: 'NETWORK_ERROR' }), new ApiError('Unavailable.', { status: 503 })])
  ('requires checking the list after an uncertain deletion without retrying', async failure => {
    const { api, remove } = fixture({ failure });
    await expect(api.deleteTask(41)).rejects.toMatchObject({ outcomeUnknown: true });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it.each([null, {}, { taskId: 42, message: 'Task deleted.' }, { taskId: 41, message: 'Unexpected' }])
  ('treats missing or mismatched success results as uncertain', async result => {
    const { api, remove } = fixture({ result });
    await expect(api.deleteTask(41)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', outcomeUnknown: true });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('times out a deletion without resending a potentially committed request', async () => {
    vi.useFakeTimers();
    const { api, remove } = fixture();
    remove.mockImplementation((_path, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Timed out.', 'AbortError')));
    }));
    const rejected = expect(api.deleteTask(41)).rejects.toMatchObject({ code: 'TIMEOUT', outcomeUnknown: true });
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
