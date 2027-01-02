import { ApiError, createApiClient } from './apiClient.js';
import { authApi } from './authApi.js';

export const TASK_STATUS_LABELS = Object.freeze({
  pending: 'To Do', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled',
});
export const TASK_PRIORITY_LABELS = Object.freeze({ low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' });

function invalidResponse(message = 'We could not read the task list. Please try again.') {
  return new ApiError(message, { code: 'INVALID_RESPONSE' });
}

function readSingleTask(result, taskId) {
  const task = readTaskPage({ tasks: [result?.task], pagination: { limit: 1, hasMore: false, nextBeforeId: null } }, 1).tasks[0];
  if (task.id !== taskId) throw invalidResponse();
  return task;
}

function requireTaskId(taskId) {
  if (!Number.isInteger(taskId) || taskId < 1 || taskId > 2147483647) {
    throw new ApiError('Choose a valid task.', { code: 'VALIDATION_ERROR', status: 400 });
  }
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

function readAssigneePage(result, limit, afterId) {
  const { assignees, pagination } = result ?? {};
  if (!Array.isArray(assignees) || pagination?.limit !== limit || assignees.length > limit
    || typeof pagination.hasMore !== 'boolean'
    || (pagination.hasMore ? assignees.length !== limit || pagination.nextAfterId !== assignees.at(-1)?.id
      : pagination.nextAfterId !== null)) throw invalidResponse('We could not read the team member list. Please try again.');
  let previous = afterId ?? null;
  const people = assignees.map(person => {
    if (typeof person?.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(person.id)
      || (previous !== null && person.id <= previous) || typeof person.name !== 'string' || !person.name.trim()) {
      throw invalidResponse('We could not read the team member list. Please try again.');
    }
    previous = person.id;
    return { id: person.id, name: person.name };
  });
  return { assignees: people, pagination: { limit, hasMore: pagination.hasMore, nextAfterId: pagination.nextAfterId } };
}

export function createTaskApi({ client = createApiClient('/api'), authentication = authApi } = {}) {
  async function request(method, path, body, signal) {
    assertNotAborted(signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    try {
      if (method === 'GET') return await client.get(path, { signal: controller.signal });
      if (method === 'PATCH') return await client.patch(path, body, { signal: controller.signal });
      if (method === 'DELETE') return await client.delete(path, { body, signal: controller.signal });
      return await client.post(path, body, { signal: controller.signal });
    }
    catch (error) {
      if (timedOut && !signal?.aborted) {
        throw new ApiError(method === 'GET' ? 'Loading tasks took too long. Please try again.'
          : method === 'DELETE' ? 'Deleting the task took too long. Check the task list before trying again.'
            : 'Saving the task took too long. Check the task list before trying again.', { code: 'TIMEOUT' });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  async function read(path, signal) {
    try { return await request('GET', path, undefined, signal); }
    catch (error) {
      assertNotAborted(signal);
      if (error.status !== 401) throw error;
      // Shared Auth serializes renewal against login/logout. Retry this GET once.
      const user = await authentication.loadSession();
      assertNotAborted(signal);
      if (!user) throw new ApiError('Your session has ended. Please sign in again.', { code: 'UNAUTHENTICATED', status: 401 });
      return request('GET', path, undefined, signal);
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
      const result = await read(path, signal);
      assertNotAborted(signal);
      return readTaskPage(result, limit);
    },
    async listAssignees({ search = '', afterId, limit = 50 } = {}, { signal } = {}) {
      const query = new URLSearchParams({ limit: String(limit) });
      if (search.trim()) query.set('search', search.trim());
      if (afterId) query.set('afterId', afterId);
      const result = await read('/tasks/assignees?' + query, signal);
      assertNotAborted(signal);
      return readAssigneePage(result, limit, afterId);
    },
    async getTask(taskId, { signal } = {}) {
      requireTaskId(taskId);
      const result = await read('/tasks/' + taskId, signal);
      assertNotAborted(signal);
      return readSingleTask(result, taskId);
    },
    async updateTask(taskId, input, { expectedUserId } = {}) {
      let sent = false;
      try {
        const user = await authentication.loadSession();
        if (!user || (expectedUserId && user.id !== expectedUserId)) {
          throw new ApiError('Your session has changed. Please sign in again.', { code: 'UNAUTHENTICATED', status: 401 });
        }
        if (!['manager', 'admin'].includes(user.role)) {
          throw new ApiError('Your account cannot edit tasks.', { code: 'FORBIDDEN', status: 403 });
        }
        requireTaskId(taskId);
        const body = { title: input.title.trim(), description: input.description.trim(),
          assigneeId: input.assigneeId, priority: input.priority, dueDate: input.dueDate };
        if (input.replaceAssigneeId) body.replaceAssigneeId = input.replaceAssigneeId;
        sent = true;
        return readSingleTask(await request('PATCH', '/tasks/' + taskId, body), taskId);
      } catch (error) {
        const safe = error instanceof ApiError ? new ApiError(error.message, error)
          : new ApiError('The task edit could not be confirmed. Please check the task list.', { code: 'REQUEST_FAILED' });
        safe.outcomeUnknown = sent && (safe.code === 'INVALID_RESPONSE'
          || ![400, 401, 403, 404, 409, 413, 415, 422, 429].includes(safe.status));
        throw safe;
      }
    },
    async deleteTask(taskId, { expectedUserId } = {}) {
      let sent = false;
      try {
        const user = await authentication.loadSession();
        if (!user || (expectedUserId && user.id !== expectedUserId)) {
          throw new ApiError('Your session has changed. Please sign in again.', { code: 'UNAUTHENTICATED', status: 401 });
        }
        if (!['manager', 'admin'].includes(user.role)) {
          throw new ApiError('Your account cannot delete tasks.', { code: 'FORBIDDEN', status: 403 });
        }
        requireTaskId(taskId);
        sent = true;
        // Empty JSON uses the existing browser-write guard. No claimed identity is sent.
        const result = await request('DELETE', '/tasks/' + taskId, {});
        if (result?.taskId !== taskId || result.message !== 'Task deleted.') {
          throw invalidResponse('We could not confirm the deletion. Please check the task list.');
        }
        return { taskId, message: 'Task deleted.' };
      } catch (error) {
        const safe = error instanceof ApiError ? new ApiError(error.message, error)
          : new ApiError('The deletion could not be confirmed. Please check the task list.', { code: 'REQUEST_FAILED' });
        safe.outcomeUnknown = sent && (safe.code === 'INVALID_RESPONSE'
          || ![400, 401, 403, 404, 409, 413, 415, 422, 429].includes(safe.status));
        throw safe;
      }
    },
    async createTask(input, { expectedUserId } = {}) {
      let sent = false;
      try {
        // Renew/check the session before sending a non-idempotent request. Never replay the POST.
        const user = await authentication.loadSession();
        if (!user || (expectedUserId && user.id !== expectedUserId)) {
          throw new ApiError('Your session has changed. Please sign in again.', { code: 'UNAUTHENTICATED', status: 401 });
        }
        if (!['manager', 'admin'].includes(user.role)) {
          throw new ApiError('Your account cannot create tasks.', { code: 'FORBIDDEN', status: 403 });
        }
        const body = { title: input.title.trim(), description: input.description.trim(),
          assigneeId: input.assigneeId, priority: input.priority, dueDate: input.dueDate };
        sent = true;
        const result = await request('POST', '/tasks', body);
        return readTaskPage({ tasks: [result?.task], pagination: { limit: 1, hasMore: false, nextBeforeId: null } }, 1).tasks[0];
      } catch (error) {
        const safe = error instanceof ApiError ? new ApiError(error.message, error)
          : new ApiError('Task creation could not be confirmed. Please check the task list.', { code: 'REQUEST_FAILED' });
        safe.outcomeUnknown = sent && (safe.code === 'INVALID_RESPONSE'
          || ![400, 401, 403, 404, 409, 413, 415, 422, 429].includes(safe.status));
        throw safe;
      }
    },
    async updateTaskStatus(taskId, status, { expectedUserId } = {}) {
      let sent = false;
      try {
        // Check/renew before the write; a failed PATCH is never automatically replayed.
        const user = await authentication.loadSession();
        if (!user || (expectedUserId && user.id !== expectedUserId)) {
          throw new ApiError('Your session has changed. Please sign in again.', { code: 'UNAUTHENTICATED', status: 401 });
        }
        if (!['employee', 'manager', 'admin'].includes(user.role)) {
          throw new ApiError('Your account cannot change task status.', { code: 'FORBIDDEN', status: 403 });
        }
        if (!Number.isInteger(taskId) || taskId < 1 || taskId > 2147483647 || !Object.hasOwn(TASK_STATUS_LABELS, status)) {
          throw new ApiError('Choose a valid task and status.', { code: 'VALIDATION_ERROR', status: 400 });
        }
        if (user.role === 'employee' && status === 'cancelled') {
          throw new ApiError('Only a manager or administrator can cancel tasks.', { code: 'FORBIDDEN', status: 403 });
        }
        sent = true;
        const result = await request('PATCH', '/tasks/' + taskId + '/status', { status });
        const task = readTaskPage({ tasks: [result?.task], pagination: { limit: 1, hasMore: false, nextBeforeId: null } }, 1).tasks[0];
        if (task.id !== taskId || task.status !== status) throw invalidResponse();
        return task;
      } catch (error) {
        const safe = error instanceof ApiError ? new ApiError(error.message, error)
          : new ApiError('The status change could not be confirmed. Please check the task list.', { code: 'REQUEST_FAILED' });
        safe.outcomeUnknown = sent && (safe.code === 'INVALID_RESPONSE'
          || ![400, 401, 403, 404, 409, 413, 415, 422, 429].includes(safe.status));
        throw safe;
      }
    },
  };
}

export const taskApi = createTaskApi();
