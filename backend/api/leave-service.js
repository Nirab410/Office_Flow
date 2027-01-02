const { createLeaveService } = require('../leave/service');
const { createLeaveRepository } = require('../repositories/leave');

function buildLeaveRepository() {
  // Share the cached pool owned by authentication; never load credentials on import.
  return createLeaveRepository({ db: require('../config/db') });
}

function createLeaveApiService({ sessions, buildRepository = buildLeaveRepository, now = Date.now } = {}) {
  if (typeof buildRepository !== 'function') throw new TypeError('A leave repository builder is required.');
  let repository;
  return createLeaveService({ sessions, now, leaves: { withTransaction(work) {
    if (!repository) {
      const built = buildRepository();
      if (!built || typeof built.withTransaction !== 'function') throw new TypeError('Invalid leave repository.');
      repository = built;
    }
    return repository.withTransaction(work);
  } } });
}

module.exports = { createLeaveApiService };
