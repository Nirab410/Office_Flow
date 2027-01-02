import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './apiClient.js';
import { createTaskApi } from './taskApi.js';

const user = { id: 'df350f34-70d2-438c-85fa-212c53b6039a', name: 'Ayesha' };
const rawTask = { id: 9, title: 'Database report', description: 'Review office work', createdBy: 'creator-id',
  status: 'pending', priority: 'high', dueDate: '2027-01-05', startDate: null,
  assignees: [{ ...user, email: 'private@example.test', employeeId: 17 }], private: 'provider-detail' };
const page = (tasks = [rawTask], pagination = {}) => ({ tasks,
  pagination: { limit: 20, hasMore: false, nextBeforeId: null, ...pagination } });
const unauthorized = () => new ApiError('Sign in again.', { code: 'UNAUTHENTICATED', status: 401 });
afterEach(() => vi.useRealTimers());

describe('database task transport', () => {
  it('uses the same-origin API with cookies and never sends a claimed role or actor', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => page() });
    const api = createTaskApi({ client: createApiClient('/api', fetcher) });
    const result = await api.listTasks({ search: 'Budget % & office', status: 'pending', priority: 'high',
      assigneeId: user.id, beforeId: 12, actor: 'forged', role: 'admin', accessToken: 'private' });
    const [url, options] = fetcher.mock.calls[0];
    const parsed = new URL(url, 'http://localhost:5173');
    expect(parsed.pathname).toBe('/api/tasks');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ search: 'Budget % & office', status: 'pending',
      priority: 'high', assigneeId: user.id, beforeId: '12', limit: '20' });
    expect(options.credentials).toBe('same-origin');
    expect(options.method).toBe('GET');
    expect(options.body).toBeUndefined();
    expect(result.tasks[0]).toEqual({ id: 9, title: rawTask.title, description: rawTask.description,
      priority: 'high', status: 'pending', dueDate: rawTask.dueDate, assignees: [user] });
    expect(JSON.stringify(result)).not.toMatch(/provider-detail|private@example|employeeId/);
  });

  it('omits empty filters and accepts null dates/descriptions and unassigned legacy tasks', async () => {
    const get = vi.fn().mockResolvedValue(page([{ ...rawTask, description: null, dueDate: null, assignees: [] }]));
    const result = await createTaskApi({ client: { get } }).listTasks({ status: 'All', priority: '', beforeId: null });
    expect(get).toHaveBeenCalledWith('/tasks?limit=20', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(result.tasks[0]).toMatchObject({ description: '', dueDate: null, assignees: [] });
  });

  it('accepts an empty authorized page without inventing demo tasks', async () => {
    const get = vi.fn().mockResolvedValue(page([]));
    expect(await createTaskApi({ client: { get } }).listTasks()).toEqual(page([]));
  });

  it('renews an expired session and retries only the failed read once', async () => {
    const get = vi.fn().mockRejectedValueOnce(unauthorized()).mockResolvedValueOnce(page());
    const loadSession = vi.fn().mockResolvedValue(user);
    await expect(createTaskApi({ client: { get }, authentication: { loadSession } }).listTasks()).resolves.toMatchObject({ tasks: [{ id: 9 }] });
    expect(loadSession).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[0][0]).toBe(get.mock.calls[1][0]);
  });

  it('ends with a sign-in error when renewal cannot restore a session', async () => {
    const get = vi.fn().mockRejectedValue(unauthorized());
    const loadSession = vi.fn().mockResolvedValue(null);
    await expect(createTaskApi({ client: { get }, authentication: { loadSession } }).listTasks())
      .rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('never enters a refresh loop when the retried read is still unauthorized', async () => {
    const get = vi.fn().mockRejectedValue(unauthorized());
    const loadSession = vi.fn().mockResolvedValue(user);
    await expect(createTaskApi({ client: { get }, authentication: { loadSession } }).listTasks()).rejects.toMatchObject({ status: 401 });
    expect(get).toHaveBeenCalledTimes(2);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it.each([400, 403, 429, 503])('surfaces HTTP %s without retrying or refreshing authentication', async status => {
    const error = new ApiError('Request unavailable.', { status });
    const get = vi.fn().mockRejectedValue(error);
    const loadSession = vi.fn();
    await expect(createTaskApi({ client: { get }, authentication: { loadSession } }).listTasks()).rejects.toBe(error);
    expect(get).toHaveBeenCalledTimes(1);
    expect(loadSession).not.toHaveBeenCalled();
  });

  it('cancels a pending read and does not turn cancellation into a renewal attempt', async () => {
    const get = vi.fn((_path, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Cancelled.', 'AbortError')));
    }));
    const controller = new AbortController();
    const loadSession = vi.fn();
    const pending = createTaskApi({ client: { get }, authentication: { loadSession } }).listTasks({}, { signal: controller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await rejected;
    expect(loadSession).not.toHaveBeenCalled();
  });

  it('does not retry a cancelled view after a shared session renewal finishes', async () => {
    let finish;
    const get = vi.fn().mockRejectedValueOnce(unauthorized());
    const loadSession = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const controller = new AbortController();
    const pending = createTaskApi({ client: { get }, authentication: { loadSession } }).listTasks({}, { signal: controller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(loadSession).toHaveBeenCalled());
    controller.abort();
    finish(user);
    await rejected;
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('reports an actionable timeout for a server that stops responding', async () => {
    vi.useFakeTimers();
    const get = vi.fn((_path, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Cancelled.', 'AbortError')));
    }));
    const pending = createTaskApi({ client: { get } }).listTasks();
    const rejected = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(get).toHaveBeenCalledTimes(1);
  });

  it.each([
    undefined,
    page([{ ...rawTask, status: 'unknown' }]),
    page([{ ...rawTask, assignees: null }]),
    page([rawTask, rawTask]),
    page([rawTask], { hasMore: true, nextBeforeId: 9 }),
    page([], { nextBeforeId: 9 }),
  ])('rejects a malformed page instead of displaying an empty or inconsistent task list', async value => {
    const get = vi.fn().mockResolvedValue(value);
    await expect(createTaskApi({ client: { get } }).listTasks()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});
