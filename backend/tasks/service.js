const { AppError, ERROR_CODES } = require('../lib/app-error');
const { toPublicUser } = require('../auth/public-user');
const { validateTaskInput } = require('./validation');
const { assertCanManageTasks } = require('./permissions');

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

  async function createTask(accessToken, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      const actor = verified?.user;
      assertCanManageTasks(actor);
      const values = validateTaskInput(input, { now: now() });

      return await tasks.withTransaction(async store => {
        // Hold the creator's profile/role and the assignee's profile/employee
        // records stable until both writes commit. No Auth HTTP calls run here.
        const profile = await store.lockCreatorProfile(actor.id);
        const currentActor = toPublicUser(profile, { id: actor.id, email: actor.email });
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

        return { task: {
          id: created.id,
          title: created.title,
          description: created.description,
          createdBy: created.createdBy,
          priority: created.priority,
          status: created.status,
          startDate: created.startDate,
          dueDate: created.dueDate,
          assignees: [{ id: assignee.id, name: assignee.name }],
        } };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  return { createTask };
}

module.exports = { createTaskService };
