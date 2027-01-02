import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './apiClient.js';
import { createTaskApi } from './taskApi.js';

const ID = '00000000-0000-4000-8000-000000000010';
const OTHER = '00000000-0000-4000-8000-000000000001';
const employee = { id: ID, name: 'Ayesha', role: 'employee', active: true };
const rawTask = { id: 41, title: 'Monthly report', description: 'Prepare report.', status: 'completed',
  priority: 'high', dueDate: '2027-01-10', assignees: [{ id: ID, name: 'Ayesha', employeeId: 17 }], internal: 'private' };
function fixture({ identity = employee, result = { task: rawTask }, failure } = {}) {
  const patch = failure ? vi.fn().mockRejectedValue(failure) : vi.fn().mockResolvedValue(result);
  const loadSession = vi.fn().mockResolvedValue(identity);
  return { patch, loadSession, api: createTaskApi({ client: { patch }, authentication: { loadSession } }) };
}
afterEach(() => vi.useRealTimers());

describe('task status transport', () => {
  it('sends one same-origin JSON PATCH after checking the session, with only the desired status', async () => {
    const events = [];
    const loadSession = vi.fn(async () => { events.push('session'); return employee; });
    const fetcher = vi.fn(async () => {
      events.push('patch');
      return new Response(JSON.stringify({ task: rawTask }), { status: 200 });
    });
    const api = createTaskApi({ client: createApiClient('/api', fetcher), authentication: { loadSession } });
    const task = await api.updateTaskStatus(41, 'completed', { expectedUserId: ID, role: 'admin' });
    expect(events).toEqual(['session', 'patch']);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/tasks/41/status', expect.objectContaining({
      method: 'PATCH', credentials: 'same-origin', body: JSON.stringify({ status: 'completed' }),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, signal: expect.any(AbortSignal),
    }));
    expect(task).toMatchObject({ id: 41, status: 'completed', assignees: [{ id: ID, name: 'Ayesha' }] });
    expect(task).not.toHaveProperty('internal');
    expect(task.assignees[0]).not.toHaveProperty('employeeId');
  });

  it.each([null, { ...employee, id: OTHER }, { ...employee, role: 'hr' }, { ...employee, role: 'owner' }])
  ('does not send when the current identity or role no longer permits the action', async identity => {
    const { api, patch } = fixture({ identity });
    await expect(api.updateTaskStatus(41, 'completed', { expectedUserId: ID })).rejects.toMatchObject({ outcomeUnknown: false });
    expect(patch).not.toHaveBeenCalled();
  });

  it('does not send during an authentication outage or employee cancellation attempt', async () => {
    const { api, patch, loadSession } = fixture();
    loadSession.mockRejectedValueOnce(new ApiError('Auth unavailable.', { status: 503 }));
    await expect(api.updateTaskStatus(41, 'completed')).rejects.toMatchObject({ status: 503, outcomeUnknown: false });
    await expect(api.updateTaskStatus(41, 'cancelled')).rejects.toMatchObject({ status: 403, outcomeUnknown: false });
    expect(patch).not.toHaveBeenCalled();
  });

  it.each([[0, 'completed'], ['41', 'completed'], [2147483648, 'completed'], [41, 'Done']])
  ('rejects invalid task/status arguments before PATCH', async (id, status) => {
    const { api, patch } = fixture();
    await expect(api.updateTaskStatus(id, status)).rejects.toMatchObject({ status: 400, outcomeUnknown: false });
    expect(patch).not.toHaveBeenCalled();
  });

  it.each(['manager', 'admin'])('allows %s cancellation through the same endpoint', async role => {
    const { api, patch } = fixture({ identity: { ...employee, role }, result: { task: { ...rawTask, status: 'cancelled' } } });
    expect((await api.updateTaskStatus(41, 'cancelled')).status).toBe('cancelled');
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403, 404, 409, 429])('does not replay a rejected PATCH with HTTP %s', async status => {
    const { api, patch, loadSession } = fixture({ failure: new ApiError('Please check the task.', {
      status, fieldErrors: { status: 'Choose a valid status.' },
    }) });
    await expect(api.updateTaskStatus(41, 'completed')).rejects.toMatchObject({ status, outcomeUnknown: false,
      fieldErrors: { status: 'Choose a valid status.' } });
    expect(patch).toHaveBeenCalledTimes(1);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it.each([new ApiError('Offline.', { code: 'NETWORK_ERROR' }), new ApiError('Unavailable.', { status: 503 })])
  ('requires checking the list after an uncertain save and never retries', async failure => {
    const { api, patch } = fixture({ failure });
    await expect(api.updateTaskStatus(41, 'completed')).rejects.toMatchObject({ outcomeUnknown: true });
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it.each([{ task: null }, { task: { ...rawTask, id: 42 } }, { task: { ...rawTask, status: 'pending' } }])
  ('does not confirm an incomplete or mismatched success result', async result => {
    const { api, patch } = fixture({ result });
    await expect(api.updateTaskStatus(41, 'completed')).rejects.toMatchObject({ code: 'INVALID_RESPONSE', outcomeUnknown: true });
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('bounds PATCH time and treats its final outcome as unknown without resending', async () => {
    vi.useFakeTimers();
    const patch = vi.fn((_path, _body, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Timed out.', 'AbortError')));
    }));
    const api = createTaskApi({ client: { patch }, authentication: { loadSession: vi.fn().mockResolvedValue(employee) } });
    const rejected = expect(api.updateTaskStatus(41, 'completed')).rejects.toMatchObject({ code: 'TIMEOUT', outcomeUnknown: true });
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(patch).toHaveBeenCalledTimes(1);
  });
});
