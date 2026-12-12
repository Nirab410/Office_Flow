const { AppError, ERROR_CODES } = require('../lib/app-error');
const { toPublicUser } = require('../auth/public-user');
const { validateBookingInput } = require('./validation');
const { assertCanBookRoom, assertRoomBookable } = require('./permissions');
const { toPublicBooking } = require('./public-booking');

function createRoomService({ sessions, rooms, now = Date.now } = {}) {
  if (!sessions || typeof sessions.verifySession !== 'function'
    || !rooms || typeof rooms.withTransaction !== 'function' || typeof now !== 'function') {
    throw new TypeError('Room services require session verification, a room repository and a clock.');
  }

  async function createBooking(accessToken, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanBookRoom(verified?.user);
      const values = validateBookingInput(input, { now: now() });
      return await rooms.withTransaction(async store => {
        const profile = await store.lockUserProfile(verified.user.id);
        const actor = toPublicUser(profile, { id: verified.user.id, email: verified.user.email });
        assertCanBookRoom(actor);
        const room = await store.lockRoom(values.roomId);
        assertRoomBookable(room);
        if (room.id !== values.roomId || typeof room.name !== 'string' || !room.name.trim()) {
          throw new Error('The locked room record is inconsistent.');
        }
        validateBookingInput(values, { now: now() });
        if (await store.hasOverlappingBooking(values)) {
          throw new AppError(ERROR_CODES.CONFLICT, 'This room is already booked for the selected time.', {
            form: 'This room is already booked for the selected time.',
          });
        }
        // Even a short conflict query can cross the selected start minute or office midnight.
        validateBookingInput(values, { now: now() });
        const created = await store.insertBooking({ ...values, organizerId: actor.id });
        if (created.roomId !== room.id || created.bookedById !== actor.id
          || created.date !== values.date || created.startTime !== values.startTime
          || created.endTime !== values.endTime || created.purpose !== values.purpose
          || created.status !== 'scheduled') throw new Error('The inserted booking is inconsistent.');
        return { booking: toPublicBooking({ ...created, roomName: room.name, bookedBy: actor.name }) };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE,
        'Room services are temporarily unavailable. Please try again later.', {}, { cause: error });
    }
  }

  return { createBooking };
}

module.exports = { createRoomService };
