const { createRoomService } = require('../rooms/service');
const { createRoomRepository } = require('../repositories/rooms');

function buildRoomRepository() { return createRoomRepository({ db: require('../config/db') }); }

/** The authentication service owns the shared pool; resolve it only after access checks. */
function createRoomApiService({ sessions, buildRepository = buildRoomRepository, now = Date.now } = {}) {
  if (typeof buildRepository !== 'function') throw new TypeError('A room repository builder is required.');
  let repository;
  return createRoomService({ sessions, now, rooms: { withTransaction(work) {
    if (!repository) {
      const built = buildRepository();
      if (!built || typeof built.withTransaction !== 'function') throw new TypeError('Invalid room repository.');
      repository = built;
    }
    return repository.withTransaction(work);
  } } });
}

module.exports = { createRoomApiService };
