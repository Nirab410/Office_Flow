const { AppError, ERROR_CODES } = require('../lib/app-error');
const { toPublicUser } = require('../auth/public-user');
const { validateTaskInput, validateTaskListInput, validateTaskId, validateTaskStatusInput } = require('./validation');
const { assertCanManageTasks, assertCanReadTask, assertCanRequestTaskStatusChange, assertCanUpdateTaskStatus, getTaskReadScope } = require('./permissions');
const { toPublicTask } = require('./public-task');

const ASSIGNEE_ROLES = new Set(['Admin', 'Manager', 'HR', 'Employee']);

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE,
    'Task services are temporarily unavailable. Please try again later.', {}, { cause });
}

function requireActiveAssignee(assignee, userId) {
  if (!assignee || assignee.id !== userId || assignee.active !== true
    || !Number.isInteger(assignee.employeeId) || assignee.employeeId < 1
    || assignee.employmentStatus !== 'active' || !ASSIGNEE_ROLES.has(assignee.role)
    || typeof assignee.name !== 'string' || !assignee.name.trim()) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the task details.', {
      assigneeId: 'Select an active team member with an active employee record.',
    });
  }
}

/** API code supplies a raw access token and form fields, never a claimed actor/role. */
function createTaskService({ sessions, tasks, now = Date.now } = {}) {
  if (!sessions || typeof sessions.verifySession !== 'function'
    || !tasks || typeof tasks.withTransaction !== 'function' || typeof now !== 'function') {
    throw new TypeError('Task services require session verification, a task repository and a clock.');
  }

  async function lockCurrentActor(store, actor) {
    const profile = await store.lockUserProfile(actor.id);
    return toPublicUser(profile, { id: actor.id, email: actor.email });
  }

  function visibleTask(actor, record) {
    const task = toPublicTask(record);
    assertCanReadTask(actor, { assigneeIds: task.assignees.map(({ id }) => id) });
    return task;
  }

  async function createTask(accessToken, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      const actor = verified?.user;
      assertCanManageTasks(actor);
      const values = validateTaskInput(input, { now: now() });

      return await tasks.withTransaction(async store => {
        // Hold the creator's profile/role and the assignee's profile/employee
        // records stable until both writes commit. No Auth HTTP calls run here.
        const currentActor = await lockCurrentActor(store, actor);
        assertCanManageTasks(currentActor);
        const assignee = await store.lockAssignee(values.assigneeId);
        requireActiveAssignee(assignee, values.assigneeId);
        // A lock wait can cross office midnight; recheck the due date before writing.
        validateTaskInput(values, { now: now() });

        const created = await store.insertTask({
          title: values.title,
          description: values.description,
          creatorId: currentActor.id,
          priority: values.priority,
          dueDate: values.dueDate,
        });
        await store.insertAssignment({ taskId: created.id, employeeId: assignee.employeeId, assignedBy: currentActor.id });

        return { task: toPublicTask({
          ...created,
          assignees: [{ id: assignee.id, name: assignee.name }],
        }) };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function listTasks(accessToken, input = {}) {
    try {
      const verified = await sessions.verifySession(accessToken);
      getTaskReadScope(verified?.user);
      const filters = validateTaskListInput(input);
      return await tasks.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        const records = await store.listVisibleTasks({ scope: getTaskReadScope(actor), filters });
        if (!Array.isArray(records) || records.length > filters.limit + 1) {
          throw new Error('The task repository returned an invalid page.');
        }
        // Check the extra row too: hasMore must not reveal an unauthorized task.
        const visible = records.map(record => visibleTask(actor, record));
        const page = visible.slice(0, filters.limit);
        const hasMore = visible.length > filters.limit;
        return { tasks: page, pagination: {
          limit: filters.limit,
          hasMore,
          nextBeforeId: hasMore ? page[page.length - 1].id : null,
        } };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function getTask(accessToken, taskId) {
    try {
      const verified = await sessions.verifySession(accessToken);
      getTaskReadScope(verified?.user);
      const id = validateTaskId(taskId);
      return await tasks.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        const record = await store.findVisibleTask({ taskId: id, scope: getTaskReadScope(actor) });
        if (!record) throw new AppError(ERROR_CODES.NOT_FOUND, 'Task not found.');
        try { return { task: visibleTask(actor, record) }; }
        catch (error) {
          if (error instanceof AppError && error.code === ERROR_CODES.FORBIDDEN) {
            throw new AppError(ERROR_CODES.NOT_FOUND, 'Task not found.');
          }
          throw error;
        }
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function updateTaskStatus(accessToken, taskId, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanRequestTaskStatusChange(verified?.user);
      const id = validateTaskId(taskId);
      const { status } = validateTaskStatusInput(input);
      return await tasks.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        assertCanRequestTaskStatusChange(actor);
        const scope = getTaskReadScope(actor);
        const task = await store.lockVisibleTask({ taskId: id, scope });
        if (!task) throw new AppError(ERROR_CODES.NOT_FOUND, 'Task not found.');

        // Lock the parent first, then existing assignments and their employee
        // records. All assignment changes must follow this same parent-first order.
        const assignments = await store.lockTaskAssignments(id);
        const facts = { ...task, assigneeIds: assignments.map(assignment => assignment.userId) };
        try { assertCanReadTask(actor, facts); }
        catch (error) {
          if (error instanceof AppError && error.code === ERROR_CODES.FORBIDDEN) {
            throw new AppError(ERROR_CODES.NOT_FOUND, 'Task not found.');
          }
          throw error;
        }
        assertCanUpdateTaskStatus(actor, facts, status);
        if (task.status !== status) {
          await store.updateTaskStatus({ taskId: id, status, previousStatus: task.status });
        }
        const record = await store.findVisibleTask({ taskId: id, scope });
        if (record?.id !== id || record.status !== status) {
          throw new Error('The updated task could not be loaded consistently.');
        }
        return { task: visibleTask(actor, record) };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  return { createTask, listTasks, getTask, updateTaskStatus };
}

module.exports = { createTaskService };
