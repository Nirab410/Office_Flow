const { AppError, ERROR_CODES } = require('../lib/app-error');
const { toPublicUser } = require('../auth/public-user');
const { validateTaskInput, validateTaskEditInput, validateTaskListInput, validateTaskId, validateTaskStatusInput, validateTaskAssigneeListInput } = require('./validation');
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

function planReassignment(assignments, { assigneeId, replaceAssigneeId }) {
  const alreadyAssigned = assignments.some(assignment => assignment.userId === assigneeId);
  let remove;
  if (replaceAssigneeId !== undefined) {
    remove = assignments.find(assignment => assignment.userId === replaceAssigneeId);
    if (!remove) {
      throw new AppError(ERROR_CODES.CONFLICT, 'Task assignments changed. Refresh the task before reassigning.');
    }
  } else if (alreadyAssigned) return { insert: false };
  else if (assignments.length === 1) remove = assignments[0];
  else if (assignments.length > 1) {
    throw new AppError(ERROR_CODES.CONFLICT, 'Choose the existing assignee to replace on this shared task.', {
      replaceAssigneeId: 'Select the existing assignee being replaced.',
    });
  }
  if (remove?.userId === assigneeId) return { insert: false };
  return { remove, insert: !alreadyAssigned };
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

  async function listTaskAssignees(accessToken, input = {}) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanManageTasks(verified?.user);
      const filters = validateTaskAssigneeListInput(input);
      return await tasks.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        assertCanManageTasks(actor);
        const records = await store.listTaskAssignees({ filters });
        if (!Array.isArray(records) || records.length > filters.limit + 1) throw new Error('Invalid assignee page.');
        let previousId = filters.afterId;
        const people = records.map(record => {
          const id = record?.id;
          if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)
            || (previousId !== null && id <= previousId)) throw new Error('Invalid assignee ordering.');
          try { requireActiveAssignee(record, id); }
          catch (cause) { throw new Error('Invalid assignee eligibility.', { cause }); }
          previousId = id;
          return { id, name: record.name };
        });
        const hasMore = people.length > filters.limit;
        const page = people.slice(0, filters.limit);
        return { assignees: page, pagination: { limit: filters.limit, hasMore,
          nextAfterId: hasMore ? page.at(-1).id : null } };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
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

  async function updateTask(accessToken, taskId, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanManageTasks(verified?.user);
      const id = validateTaskId(taskId);
      const form = validateTaskEditInput(input);
      return await tasks.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        assertCanManageTasks(actor);
        const scope = getTaskReadScope(actor);
        const task = await store.lockVisibleTask({ taskId: id, scope });
        if (!task) throw new AppError(ERROR_CODES.NOT_FOUND, 'Task not found.');
        const assignments = await store.lockTaskAssignments(id);
        const plan = planReassignment(assignments, form);
        const assignee = await store.lockAssignee(form.assigneeId);
        requireActiveAssignee(assignee, form.assigneeId);
        const values = validateTaskInput(form, { now: now(), existingDueDate: task.dueDate });
        if (task.startDate && values.dueDate < task.startDate) {
          throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Please check the task details.', {
            dueDate: "Due date cannot be before the task's start date.",
          });
        }

        await store.updateTaskDetails({ taskId: id, ...values });
        if (plan.remove) await store.removeAssignment({ taskId: id, assignmentId: plan.remove.id });
        if (plan.insert) await store.insertAssignment({ taskId: id, employeeId: assignee.employeeId, assignedBy: actor.id });

        const record = await store.findVisibleTask({ taskId: id, scope });
        const expectedIds = assignments.filter(assignment => assignment.id !== plan.remove?.id)
          .map(assignment => assignment.userId).filter(userId => typeof userId === 'string');
        if (plan.insert) expectedIds.push(values.assigneeId);
        if (record?.id !== id || record.title !== values.title || record.description !== values.description
          || record.priority !== values.priority || record.dueDate !== values.dueDate || record.status !== task.status
          || !Array.isArray(record.assignees) || record.assignees.length !== expectedIds.length
          || expectedIds.some(userId => !record.assignees.some(person => person.id === userId))) {
          throw new Error('The edited task could not be loaded consistently.');
        }
        return { task: visibleTask(actor, record) };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function deleteTask(accessToken, taskId) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanManageTasks(verified?.user);
      const id = validateTaskId(taskId);
      return await tasks.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        assertCanManageTasks(actor);
        const scope = getTaskReadScope(actor);
        const task = await store.lockVisibleTask({ taskId: id, scope });
        if (!task) throw new AppError(ERROR_CODES.NOT_FOUND, 'Task not found.');
        await store.lockTaskAssignments(id);
        await store.deleteTask(id);
        if (await store.findVisibleTask({ taskId: id, scope })) {
          throw new Error('The deleted task is still visible in the transaction.');
        }
        return { message: 'Task deleted.', taskId: id };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  return { createTask, listTasks, getTask, updateTaskStatus, updateTask, deleteTask, listTaskAssignees };
}

module.exports = { createTaskService };
