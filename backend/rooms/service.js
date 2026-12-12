const { AppError, ERROR_CODES } = require('../lib/app-error');
const { toPublicUser } = require('../auth/public-user');
const { validateBookingInput, validateBookingId, validateBookingListInput, validateRoomInput, validateRoomId, validateRoomListInput } = require('./validation');
const { assertCanBookRoom, assertRoomBookable, assertCanReadRooms, assertCanReadBooking, assertCanCancelBooking, assertCanManageRooms } = require('./permissions');
const { toPublicBooking } = require('./public-booking');
const { toPublicRoom } = require('./public-room');
const { officeDateTime, storedTimeMicroseconds } = require('./calendar');
const { encodeBookingCursor } = require('./booking-cursor');

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE,
    'Room services are temporarily unavailable. Please try again later.', {}, { cause });
}

function compareBookings(first, second) {
  return first.date.localeCompare(second.date)
    || storedTimeMicroseconds(first.startTime) - storedTimeMicroseconds(second.startTime) || first.id - second.id;
}

function duplicateRoomName(cause) {
  return new AppError(ERROR_CODES.CONFLICT, 'A room with this name already exists.',
    { name: 'A room with this name already exists.' }, { cause });
}

function roomWriteError(error) {
  if (error instanceof AppError) return error;
  if (error?.code === '23505' && error.constraint === 'meeting_rooms_room_name_key') return duplicateRoomName(error);
  return unavailable(error);
}

function checkRoomWrite(record, values) {
  if (!record || record.name !== values.name || record.location !== values.location || record.capacity !== values.capacity
    || record.amenities !== values.amenities || record.isAvailable !== (values.status === 'available')) {
    throw new Error('The saved room is inconsistent.');
  }
  return toPublicRoom(record);
}

function createRoomService({ sessions, rooms, now = Date.now } = {}) {
  if (!sessions || typeof sessions.verifySession !== 'function'
    || !rooms || typeof rooms.withTransaction !== 'function' || typeof now !== 'function') {
    throw new TypeError('Room services require session verification, a room repository and a clock.');
  }

  async function lockCurrentActor(store, user) {
    return toPublicUser(await store.lockUserProfile(user.id), { id: user.id, email: user.email });
  }

  async function createBooking(accessToken, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanBookRoom(verified?.user);
      const values = validateBookingInput(input, { now: now() });
      return await rooms.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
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
          || created.status !== 'scheduled' || !(created.createdAt instanceof Date)
          || !Number.isFinite(created.createdAt.getTime())) throw new Error('The inserted booking is inconsistent.');
        return { booking: toPublicBooking({ ...created, roomName: room.name, bookedBy: actor.name }) };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function listBookings(accessToken, input = {}) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanReadRooms(verified?.user);
      const filters = validateBookingListInput(input);
      return await rooms.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        assertCanReadRooms(actor);
        const clock = now();
        officeDateTime(clock);
        const records = await store.listBookings({ filters, at: new Date(clock).toISOString() });
        if (!Array.isArray(records) || records.length > filters.limit + 1) throw new Error('Invalid booking page.');
        const visible = records.map(record => { assertCanReadBooking(actor, record); return toPublicBooking(record); });
        if (visible.some((record, index) => (index > 0 && compareBookings(record, visible[index - 1]) <= 0)
          || (filters.cursor !== null && compareBookings(record, filters.cursor) <= 0))) throw new Error('Invalid booking page order.');
        const page = visible.slice(0, filters.limit);
        const hasMore = visible.length > filters.limit;
        return { bookings: page, pagination: { limit: filters.limit, hasMore,
          nextCursor: hasMore ? encodeBookingCursor(page[page.length - 1]) : null } };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function getBooking(accessToken, bookingId) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanReadRooms(verified?.user);
      const id = validateBookingId(bookingId);
      return await rooms.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        const record = await store.findBooking(id);
        assertCanReadBooking(actor, record);
        const booking = toPublicBooking(record);
        if (booking.id !== id) throw new Error('Invalid booking lookup.');
        return { booking };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function cancelBooking(accessToken, bookingId) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanReadRooms(verified?.user);
      const id = validateBookingId(bookingId);
      return await rooms.withTransaction(async store => {
        const actor = await lockCurrentActor(store, verified.user);
        // Discover the parent without locking the child ahead of the shared room mutex.
        const location = await store.findBookingRoom(id);
        if (!location) throw new AppError(ERROR_CODES.NOT_FOUND, 'Booking not found.');
        if (location.id !== id || (location.roomId !== null && (!Number.isInteger(location.roomId)
          || location.roomId < 1 || location.roomId > 2147483647))) throw new Error('Invalid booking room link.');
        if (location.roomId !== null) {
          const room = await store.lockRoom(location.roomId);
          if (!room || room.id !== location.roomId) {
            throw new AppError(ERROR_CODES.CONFLICT, 'The booking room changed. Please refresh and try again.');
          }
        }
        // Roomless history has no room mutex to acquire; its own row lock serializes cancellation.
        const stored = await store.lockBooking(id);
        if (!stored) throw new AppError(ERROR_CODES.NOT_FOUND, 'Booking not found.');
        if (stored.id !== id || stored.roomId !== location.roomId) {
          throw new AppError(ERROR_CODES.CONFLICT, 'The booking room changed. Please refresh and try again.');
        }
        assertCanCancelBooking(actor, stored);
        if (![null, 'scheduled', 'completed', 'cancelled'].includes(stored.status)) throw new Error('Invalid booking state.');
        if (stored.status !== 'cancelled') {
          await store.cancelBooking({ bookingId: id, roomId: stored.roomId, previousStatus: stored.status });
        }
        const record = await store.findBooking(id);
        if (!record || record.status !== 'cancelled'
          || ['id', 'roomId', 'bookedById', 'date', 'startTime', 'endTime', 'purpose'].some(key => record[key] !== stored[key])
          || (record.createdAt === null ? stored.createdAt !== null
            : !(record.createdAt instanceof Date) || !(stored.createdAt instanceof Date)
              || record.createdAt.getTime() !== stored.createdAt.getTime())) throw new Error('The cancelled booking is inconsistent.');
        return { booking: toPublicBooking(record) };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function listRooms(accessToken, input = {}) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanReadRooms(verified?.user);
      const filters = validateRoomListInput(input);
      return await rooms.withTransaction(async store => {
        assertCanReadRooms(await lockCurrentActor(store, verified.user));
        const records = await store.listRooms(filters);
        if (!Array.isArray(records) || records.length > filters.limit + 1) throw new Error('Invalid room page.');
        const visible = records.map(toPublicRoom);
        if (visible.some((room, index) => (index > 0 && room.id <= visible[index - 1].id)
          || (filters.afterId !== null && room.id <= filters.afterId))) throw new Error('Invalid room page order.');
        const page = visible.slice(0, filters.limit);
        const hasMore = visible.length > filters.limit;
        return { rooms: page, pagination: { limit: filters.limit, hasMore, nextAfterId: hasMore ? page[page.length - 1].id : null } };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function getRoom(accessToken, roomId) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanReadRooms(verified?.user);
      const id = validateRoomId(roomId);
      return await rooms.withTransaction(async store => {
        assertCanReadRooms(await lockCurrentActor(store, verified.user));
        const record = await store.findRoom(id);
        if (!record) throw new AppError(ERROR_CODES.NOT_FOUND, 'Meeting room not found.');
        const room = toPublicRoom(record);
        if (room.id !== id) throw new Error('Invalid room lookup.');
        return { room };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable(error);
    }
  }

  async function createRoom(accessToken, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanManageRooms(verified?.user);
      const values = validateRoomInput(input);
      return await rooms.withTransaction(async store => {
        assertCanManageRooms(await lockCurrentActor(store, verified.user));
        await store.lockRoomCatalog();
        if (await store.isRoomNameTaken({ name: values.name })) throw duplicateRoomName();
        const record = await store.insertRoom(values);
        if (!(record.createdAt instanceof Date)) throw new Error('The created room has no creation timestamp.');
        return { room: checkRoomWrite(record, values) };
      });
    } catch (error) { throw roomWriteError(error); }
  }

  async function updateRoom(accessToken, roomId, input) {
    try {
      const verified = await sessions.verifySession(accessToken);
      assertCanManageRooms(verified?.user);
      const id = validateRoomId(roomId);
      const values = validateRoomInput(input);
      return await rooms.withTransaction(async store => {
        assertCanManageRooms(await lockCurrentActor(store, verified.user));
        // All room-management writers take the catalog mutex before any room row lock.
        await store.lockRoomCatalog();
        const previous = await store.lockRoom(id);
        if (!previous) throw new AppError(ERROR_CODES.NOT_FOUND, 'Meeting room not found.');
        const oldRoom = toPublicRoom(previous);
        if (oldRoom.id !== id) throw new Error('Invalid locked room.');
        if (await store.isRoomNameTaken({ name: values.name, excludeId: id })) throw duplicateRoomName();
        const record = await store.updateRoom({ roomId: id, ...values });
        const room = checkRoomWrite(record, values);
        if (room.id !== id || room.createdAt !== oldRoom.createdAt) throw new Error('The room identity or creation time changed.');
        return { room };
      });
    } catch (error) { throw roomWriteError(error); }
  }

  return { createBooking, listBookings, getBooking, cancelBooking, listRooms, getRoom, createRoom, updateRoom };
}

module.exports = { createRoomService };
