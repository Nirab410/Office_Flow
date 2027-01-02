import { ApiError, createApiClient } from './apiClient.js';
import { authApi } from './authApi.js';

export const TASK_STATUS_LABELS = Object.freeze({
  pending: 'To Do', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled',
});
export const TASK_PRIORITY_LABELS = Object.freeze({ low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' });

function invalidResponse() {
  return new ApiError('We could not read the task list. Please try again.', { code: 'INVALID_RESPONSE' });
}

function readTaskPage(result, limit) {
  const { tasks, pagination } = result ?? {};
  if (!Array.isArray(tasks) || pagination?.limit !== limit || tasks.length > limit
    || typeof pagination.hasMore !== 'boolean'
    || (pagination.hasMore
      ? tasks.length !== limit || pagination.nextBeforeId !== tasks.at(-1)?.id
      : pagination.nextBeforeId !== null)) throw invalidResponse();
  const ids = new Set();
  const publicTasks = tasks.map(task => {
    if (!Number.isInteger(task?.id) || task.id < 1 || task.id > 2147483647 || ids.has(task.id)
      || typeof task.title !== 'string' || !task.title
      || (task.description !== null && typeof task.description !== 'string')
      || !Object.hasOwn(TASK_STATUS_LABELS, task.status) || !Object.hasOwn(TASK_PRIORITY_LABELS, task.priority)
      || (task.dueDate !== null && (typeof task.dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(task.dueDate)))
      || !Array.isArray(task.assignees)
      || task.assignees.some(person => typeof person?.id !== 'string' || !person.id
        || typeof person.name !== 'string' || !person.name)) throw invalidResponse();
    ids.add(task.id);
    return { id: task.id, title: task.title, description: task.description ?? '', priority: task.priority,
      status: task.status, dueDate: task.dueDate,
      assignees: task.assignees.map(({ id, name }) => ({ id, name })) };
  });
  return { tasks: publicTasks, pagination: { limit, hasMore: pagination.hasMore, nextBeforeId: pagination.nextBeforeId } };
}

function assertNotAborted(signal) {
  if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError');
}

export function createTaskApi({ client = createApiClient('/api'), authentication = authApi } = {}) {
  async function get(path, signal) {
    assertNotAborted(signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    try { return await client.get(path, { signal: controller.signal }); }
    catch (error) {
      if (timedOut && !signal?.aborted) {
        throw new ApiError('Loading tasks took too long. Please try again.', { code: 'TIMEOUT' });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  return {
    async listTasks(filters = {}, { signal } = {}) {
      const limit = filters.limit ?? 20;
      const query = new URLSearchParams();
      // Browser filters never send a claimed actor, role, cookie or visibility scope.
      for (const field of ['search', 'status', 'priority', 'assigneeId', 'beforeId']) {
        const value = filters[field];
        if (value !== undefined && value !== null && value !== '' && value !== 'All') query.set(field, String(value));
      }
      query.set('limit', String(limit));
      const path = '/tasks?' + query.toString();
      let result;
      try { result = await get(path, signal); }
      catch (error) {
        assertNotAborted(signal);
        if (error.status !== 401) throw error;
        // Shared Auth serializes renewal against login/logout. Retry this GET once.
        const user = await authentication.loadSession();
        assertNotAborted(signal);
        if (!user) throw new ApiError('Your session has ended. Please sign in again.', {
          code: 'UNAUTHENTICATED', status: 401,
        });
        result = await get(path, signal);
      }
      assertNotAborted(signal);
      return readTaskPage(result, limit);
    },
  };
}

export const taskApi = createTaskApi();
