import { ApiError, createApiClient } from './apiClient.js';
import { authApi } from './authApi.js';
import { isCalendarDate } from './officeDate.js';
import { bookingCursor, storedTimeMicroseconds } from './roomTime.js';

export const ROOM_STATUS_LABELS = Object.freeze({ available: 'Available', maintenance: 'Maintenance' });
export const BOOKING_STATUS_LABELS = Object.freeze({ scheduled: 'Scheduled', completed: 'Completed', cancelled: 'Cancelled' });
const isId = id => Number.isInteger(id) && id > 0 && id <= 2147483647;
const isUser = id => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
const invalid = () => new ApiError('We could not read the room or reservation information. Please refresh.', { code: 'INVALID_RESPONSE' });
const notAborted = signal => { if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError'); };
function requireId(id) { if (!isId(id)) throw new ApiError('Choose a valid room or reservation.', { status: 400, code: 'VALIDATION_ERROR' }); }
function validTimestamp(value) {
  if (value === null) return true;
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function readRoom(room) {
  if (!isId(room?.id) || typeof room.name !== 'string' || !room.name.trim()
    || (room.location !== null && typeof room.location !== 'string') || !isId(room.capacity)
    || typeof room.amenities !== 'string' || ![null, 'available', 'maintenance'].includes(room.status)
    || !validTimestamp(room.createdAt)) throw invalid();
  return { id: room.id, name: room.name, location: room.location, capacity: room.capacity,
    amenities: room.amenities, status: room.status, createdAt: room.createdAt };
}
function readBooking(booking) {
  const start = storedTimeMicroseconds(booking?.startTime), end = storedTimeMicroseconds(booking?.endTime);
  if (!isId(booking?.id) || (booking.roomId === null ? booking.roomName !== null
    : !isId(booking.roomId) || typeof booking.roomName !== 'string' || !booking.roomName.trim())
    || (booking.bookedById === null ? booking.bookedBy !== null
      : !isUser(booking.bookedById) || typeof booking.bookedBy !== 'string' || !booking.bookedBy.trim())
    || !isCalendarDate(booking.date) || start === null || end === null || end <= start
    || typeof booking.purpose !== 'string' || ![null, 'scheduled', 'completed', 'cancelled'].includes(booking.status)
    || !validTimestamp(booking.createdAt)) throw invalid();
  return { id: booking.id, roomId: booking.roomId, roomName: booking.roomName, bookedById: booking.bookedById,
    bookedBy: booking.bookedBy, date: booking.date, startTime: booking.startTime, endTime: booking.endTime,
    purpose: booking.purpose, status: booking.status, createdAt: booking.createdAt };
}
function compareBookings(a, b) {
  return a.date.localeCompare(b.date) || storedTimeMicroseconds(a.startTime) - storedTimeMicroseconds(b.startTime) || a.id - b.id;
}
function readPage(result, key, limit, cursor) {
  const list = result?.[key], p = result?.pagination;
  if (!Array.isArray(list) || p?.limit !== limit || list.length > limit || typeof p.hasMore !== 'boolean'
    || (p.hasMore && list.length !== limit)) throw invalid();
  const rows = list.map(key === 'rooms' ? readRoom : readBooking);
  const cursorKey = key === 'rooms' ? 'nextAfterId' : 'nextCursor';
  const next = p.hasMore ? key === 'rooms' ? rows.at(-1).id : bookingCursor(rows.at(-1)) : null;
  if (p[cursorKey] !== next || (p.hasMore && next === cursor)) throw invalid();
  for (let i = 0; i < rows.length; i++) {
    if (key === 'rooms' && rows[i].id <= (i ? rows[i - 1].id : cursor ?? 0)) throw invalid();
    if (key === 'bookings' && i > 0 && compareBookings(rows[i], rows[i - 1]) <= 0) throw invalid();
  }
  return { [key]: rows, pagination: { limit, hasMore: p.hasMore, [cursorKey]: next } };
}

export function createRoomApi({ client = createApiClient('/api'), authentication = authApi } = {}) {
  async function request(method, path, body, signal) {
    notAborted(signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    try {
      if (method === 'GET') return await client.get(path, { signal: controller.signal });
      if (method === 'POST') return await client.post(path, body, { signal: controller.signal });
      return await client.patch(path, body, { signal: controller.signal });
    } catch (error) {
      if (timedOut && !signal?.aborted) throw new ApiError(method === 'GET' ? 'Loading room information took too long. Please try again.'
        : 'Saving took too long. Refresh rooms and reservations before trying again.', { code: 'TIMEOUT' });
      throw error;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  async function read(path, signal) {
    try { return await request('GET', path, undefined, signal); }
    catch (error) {
      notAborted(signal);
      if (error.status !== 401) throw error;
      const user = await authentication.loadSession();
      notAborted(signal);
      if (!user) throw new ApiError('Your session has ended. Please sign in again.', { status: 401, code: 'UNAUTHENTICATED' });
      return request('GET', path, undefined, signal);
    }
  }
  async function mutate(method, prepare, options = {}, kind = 'book') {
    let sent = false;
    try {
      const user = await authentication.loadSession();
      if (!user || (options.expectedUserId && user.id !== options.expectedUserId)) throw new ApiError('Your session has changed. Please sign in again.', { status: 401, code: 'UNAUTHENTICATED' });
      const manages = ['manager', 'admin'].includes(user.role);
      if (user.active !== true || !['employee', 'hr', 'manager', 'admin'].includes(user.role)
        || (kind === 'manage' && !manages)
        || (kind === 'cancel' && !manages && Object.hasOwn(options, 'expectedOrganizerId')
          && options.expectedOrganizerId?.toLowerCase() !== user.id.toLowerCase())) {
        throw new ApiError('Your account cannot perform this room action.', { status: 403, code: 'FORBIDDEN' });
      }
      const { path, body, parse } = prepare(user);
      sent = true;
      return parse(await request(method, path, body));
    } catch (error) {
      const safe = error instanceof ApiError ? new ApiError(error.message, error)
        : new ApiError('The change could not be confirmed. Please refresh rooms and reservations.', { code: 'REQUEST_FAILED' });
      safe.outcomeUnknown = sent && (safe.code === 'INVALID_RESPONSE' || ![400, 401, 403, 404, 409, 413, 415, 422, 429].includes(safe.status));
      throw safe;
    }
  }
  function roomWrite(method, id, input, options) {
    return mutate(method, () => {
      if (id !== null) requireId(id);
      const body = { name: input.name.trim(), location: input.location.trim(), capacity: Number(input.capacity),
        amenities: (input.amenities ?? '').trim(), status: input.status };
      return { path: id === null ? '/rooms' : '/rooms/' + id, body, parse(result) {
        const room = readRoom(result?.room);
        if ((id !== null && room.id !== id) || (id === null && room.createdAt === null)
          || Object.keys(body).some(key => room[key] !== body[key])) throw invalid();
        return room;
      } };
    }, options, 'manage');
  }
  return {
    async listRooms(filters = {}, { signal } = {}) {
      const limit = filters.limit ?? 20, query = new URLSearchParams({ limit: String(limit) });
      for (const field of ['status', 'afterId']) if (![undefined, null, '', 'All'].includes(filters[field])) query.set(field, String(filters[field]));
      const result = await read('/rooms?' + query, signal); notAborted(signal);
      return readPage(result, 'rooms', limit, filters.afterId);
    },
    async listBookings(filters = {}, { signal } = {}) {
      const limit = filters.limit ?? 20, query = new URLSearchParams({ limit: String(limit) });
      for (const field of ['period', 'status', 'roomId', 'cursor']) if (![undefined, null, ''].includes(filters[field])) query.set(field, String(filters[field]));
      const result = await read('/room-bookings?' + query, signal); notAborted(signal);
      return readPage(result, 'bookings', limit, filters.cursor);
    },
    async getRoom(id, { signal } = {}) {
      requireId(id); const result = await read('/rooms/' + id, signal); notAborted(signal);
      const room = readRoom(result?.room); if (room.id !== id) throw invalid(); return room;
    },
    async getBooking(id, { signal } = {}) {
      requireId(id); const result = await read('/room-bookings/' + id, signal); notAborted(signal);
      const booking = readBooking(result?.booking); if (booking.id !== id) throw invalid(); return booking;
    },
    createRoom: (input, options) => roomWrite('POST', null, input, options),
    updateRoom: (id, input, options) => roomWrite('PATCH', id, input, options),
    createBooking(input, options) {
      return mutate('POST', user => {
        requireId(input.roomId);
        const body = { roomId: input.roomId, date: input.date, startTime: input.startTime, endTime: input.endTime, purpose: input.purpose.trim() };
        return { path: '/room-bookings', body, parse(result) {
          const booking = readBooking(result?.booking);
          if (booking.bookedById !== user.id || booking.status !== 'scheduled' || booking.createdAt === null
            || Object.keys(body).some(key => booking[key] !== body[key])) throw invalid();
          return booking;
        } };
      }, options);
    },
    cancelBooking(id, options) {
      return mutate('PATCH', () => {
        requireId(id);
        return { path: '/room-bookings/' + id + '/cancel', body: {}, parse(result) {
          const booking = readBooking(result?.booking);
          if (booking.id !== id || booking.status !== 'cancelled') throw invalid();
          return booking;
        } };
      }, options, 'cancel');
    },
  };
}

export const roomApi = createRoomApi();
