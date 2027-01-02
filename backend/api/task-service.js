const { createTaskService } = require('../tasks/service');
const { createTaskRepository } = require('../repositories/tasks');

function buildTaskRepository() {
  // Use the same cached pool owned by the authentication service. This runs
  // only after session verification, role checks and input validation succeed.
  return createTaskRepository({ db: require('../config/db') });
}

/** Compose existing business logic without loading credentials at startup. */
function createTaskApiService({ sessions, buildRepository = buildTaskRepository, now = Date.now } = {}) {
  if (typeof buildRepository !== 'function') throw new TypeError('A task repository builder is required.');
  let repository;
  const tasks = {
    withTransaction(work) {
      if (!repository) {
        const built = buildRepository();
        if (!built || typeof built.withTransaction !== 'function') throw new TypeError('Invalid task repository.');
        repository = built;
      }
      return repository.withTransaction(work);
    },
  };
  return createTaskService({ sessions, tasks, now });
}

module.exports = { createTaskApiService };
