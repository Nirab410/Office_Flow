/** A shared allowlist keeps internal database fields out of API results. */
function toPublicTask(task) {
  if (!task || !Number.isInteger(task.id) || task.id < 1 || !Array.isArray(task.assignees)) {
    throw new TypeError('The task repository returned an invalid task.');
  }
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    createdBy: task.createdBy,
    priority: task.priority,
    status: task.status,
    startDate: task.startDate,
    dueDate: task.dueDate,
    assignees: task.assignees.map(({ id, name }) => ({ id, name })),
  };
}

module.exports = { toPublicTask };
