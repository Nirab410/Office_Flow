import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './apiClient.js';
import { createTaskApi } from './taskApi.js';

const ID = '00000000-0000-4000-8000-000000000010';
const PERSON = '00000000-0000-4000-8000-000000000001';
const manager = { id: ID, role: 'manager', active: true };
const input = { title: ' Updated report ', description: ' Updated work. ', assigneeId: PERSON, priority: 'high', dueDate: '2099-01-11' };
const task = { id: 41, ...input, title: 'Updated report', description: 'Updated work.', status: 'in_progress',
  assignees: [{ id: PERSON, name: 'Ayesha' }], internal: 'private' };
function fixture({ identity = manager, response = { task }, failure } = {}) {
  const patch = failure ? vi.fn().mockRejectedValue(failure) : vi.fn().mockResolvedValue(response);
  const get = vi.fn().mockResolvedValue(response);
  const loadSession = vi.fn().mockResolvedValue(identity);
  return { patch, get, loadSession, api: createTaskApi({ client: { get, patch }, authentication: { loadSession } }) };
}
afterEach(() => vi.useRealTimers());

describe('task lookup and editing transport', () => {
  it('reads a single task and strips internal fields', async () => {
    const { api, get } = fixture();
    const result = await api.getTask(41);
    expect(get).toHaveBeenCalledExactlyOnceWith('/tasks/41', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(result).toMatchObject({ id: 41, title: 'Updated report', status: 'in_progress' });
    expect(result).not.toHaveProperty('internal');
  });
  it('renews an expired single-task GET once', async () => {
    const { api, get, loadSession } = fixture();
    get.mockRejectedValueOnce(new ApiError('Expired.', { status: 401 }));
    await api.getTask(41);
    expect(get).toHaveBeenCalledTimes(2);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });
  it('aborts obsolete lookup requests without starting session renewal', async () => {
    const { api, get, loadSession } = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(api.getTask(41, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(get).not.toHaveBeenCalled();
    expect(loadSession).not.toHaveBeenCalled();
  });
  it('checks the manager session before sending allowed fields and optional replacement only', async () => {
    const { api, patch, loadSession } = fixture();
    const result = await api.updateTask(41, { ...input, replaceAssigneeId: ID, status: 'completed', createdBy: PERSON,
      role: 'admin', startDate: '1900-01-01', existingDueDate: '1900-01-01' }, { expectedUserId: ID });
    expect(loadSession).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledExactlyOnceWith('/tasks/41', { ...input, title: 'Updated report', description: 'Updated work.', replaceAssigneeId: ID }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(result.status).toBe('in_progress');
    expect(result).not.toHaveProperty('internal');
  });
  it('omits an empty replacement pointer for an ordinary unchanged/single assignment', async () => {
    const { api, patch } = fixture();
    await api.updateTask(41, { ...input, replaceAssigneeId: '' });
    expect(patch.mock.calls[0][1]).not.toHaveProperty('replaceAssigneeId');
  });
  it.each([null, { ...manager, role: 'employee' }, { ...manager, role: 'hr' }, { ...manager, id: PERSON }])
  ('does not send an edit when the identity or management role no longer matches', async identity => {
    const { api, patch } = fixture({ identity });
    await expect(api.updateTask(41, input, { expectedUserId: ID })).rejects.toMatchObject({ outcomeUnknown: false });
    expect(patch).not.toHaveBeenCalled();
  });
  it('does not write when session checking fails or the task ID is invalid', async () => {
    const { api, patch, get, loadSession } = fixture();
    loadSession.mockRejectedValueOnce(new ApiError('Auth unavailable.', { status: 503 }));
    await expect(api.updateTask(41, input)).rejects.toMatchObject({ status: 503, outcomeUnknown: false });
    await expect(api.updateTask(0, input)).rejects.toMatchObject({ status: 400, outcomeUnknown: false });
    await expect(api.getTask('41')).rejects.toMatchObject({ status: 400 });
    expect(patch).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });
  it.each([400, 401, 403, 404, 409, 429])('does not replay rejected PATCH %s and preserves useful field errors', async status => {
    const { api, patch, loadSession } = fixture({ failure: new ApiError('Please check the task.', {
      status, fieldErrors: { assigneeId: 'No longer eligible.' },
    }) });
    await expect(api.updateTask(41, input)).rejects.toMatchObject({ status, outcomeUnknown: false,
      fieldErrors: { assigneeId: 'No longer eligible.' } });
    expect(patch).toHaveBeenCalledTimes(1);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });
  it.each([new ApiError('Offline.', { code: 'NETWORK_ERROR' }), new ApiError('Unavailable.', { status: 503 })])
  ('marks an unconfirmed edit as uncertain without resending', async failure => {
    const { api, patch } = fixture({ failure });
    await expect(api.updateTask(41, input)).rejects.toMatchObject({ outcomeUnknown: true });
    expect(patch).toHaveBeenCalledTimes(1);
  });
  it.each([{ task: null }, { task: { ...task, id: 42 } }])('rejects malformed or wrong-task responses for lookup and editing', async response => {
    const { api } = fixture({ response });
    await expect(api.getTask(41)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    await expect(api.updateTask(41, input)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', outcomeUnknown: true });
  });
  it('bounds edit time and requires a list check after a timeout', async () => {
    vi.useFakeTimers();
    const { api, patch } = fixture();
    patch.mockImplementation((_path, _body, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Timed out.', 'AbortError')));
    }));
    const rejected = expect(api.updateTask(41, input)).rejects.toMatchObject({ code: 'TIMEOUT', outcomeUnknown: true });
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(patch).toHaveBeenCalledTimes(1);
  });
});
