const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../../app');
const { createRoomRouter } = require('../../api/room-router');
const { createRoomApiService } = require('../../api/room-service');
const { ACCESS_COOKIE } = require('../../api/session-cookies');
const { AppError, ERROR_CODES } = require('../../lib/app-error');
const { storedTimeMicroseconds } = require('../../rooms/calendar');

const ID = '00000000-0000-4000-8000-000000000010';
const OTHER = '00000000-0000-4000-8000-000000000001';
const TOKEN = 'fake-room-session';
const PRIVATE = 'PRIVATE_DATABASE_DIAGNOSTIC';
const NOW = Date.UTC(2027, 0, 2, 12);
const CREATED = new Date('2026-12-20T04:00:00.000Z');
const actor = { id: ID, name: 'Ayesha', role: 'employee', active: true, email: 'ayesha@example.test' };
const profile = { id: ID, name: 'Ayesha', role: 'Employee', active: true };
const room = (id = 1, values = {}) => ({ id, name: id === 1 ? 'Summit' : 'Board', location: 'Floor 2', capacity: 8,
  amenities: 'Display', isAvailable: true, createdAt: CREATED, internal: PRIVATE, ...values });
const booking = (id = 10, values = {}) => ({ id, roomId: 1, bookedById: ID, date: '2027-01-10',
  startTime: '09:00:00', endTime: '10:00:00', purpose: 'Planning', status: 'scheduled', createdAt: CREATED, internal: PRIVATE, ...values });
const roomInput = { name: ' Studio ', location: ' Floor 3 ', capacity: 12, amenities: ' Whiteboard ', status: 'available' };
const bookingInput = { roomId: 1, date: '2027-01-11', startTime: '10:00', endTime: '11:00', purpose: ' New planning ' };

async function fixture(t, { user = actor, currentProfile = profile,
  rooms = [room(), room(2, { isAvailable: false }), room(3, { name: 'Legacy', isAvailable: null, location: null, amenities: null, createdAt: null })],
  bookings = [booking(), booking(11, { bookedById: OTHER, date: '2000-01-01', purpose: 'Past meeting', status: 'completed' }),
    booking(12, { roomId: null, bookedById: null, date: '2027-01-15', startTime: '23:00:00.000001', endTime: '24:00:00', status: null, createdAt: null })],
  failure, suppliedService, bookingLimit = 100, cancellationLimit = 100, managementLimit = 100 } = {}) {
  const state = structuredClone({ rooms, bookings });
  const calls = { tokens: [], events: [], builds: 0, changes: [], roomLocks: [] };
  const repository = { async withTransaction(work) {
    calls.events.push('begin');
    const draft = structuredClone(state);
    function fail(step) { if (failure === step) throw new Error(PRIVATE); }
    function readBooking(id) {
      const row = draft.bookings.find(value => value.id === id);
      if (!row) return null;
      return { ...row, roomName: row.roomId === null ? null : draft.rooms.find(value => value.id === row.roomId)?.name,
        bookedBy: row.bookedById === null ? null : row.bookedById === ID ? 'Ayesha' : 'Hasan' };
    }
    try {
      const result = await work({
        async lockUserProfile() { return currentProfile; },
        async listRooms(filters) {
          fail('listRooms');
          return draft.rooms.filter(value => (filters.status === null || value.isAvailable === (filters.status === 'available'))
            && (filters.afterId === null || value.id > filters.afterId)).sort((a, b) => a.id - b.id).slice(0, filters.limit + 1);
        },
        async findRoom(id) { return draft.rooms.find(value => value.id === id) ?? null; },
        async lockRoom(id) { calls.roomLocks.push(id); return structuredClone(draft.rooms.find(value => value.id === id) ?? null); },
        async lockRoomCatalog() { calls.events.push('catalogLock'); },
        async isRoomNameTaken({ name, excludeId }) { return draft.rooms.some(value => value.id !== excludeId && value.name.toLowerCase() === name.toLowerCase()); },
        async insertRoom(values) {
          fail('insertRoom'); calls.changes.push('insertRoom');
          const saved = { ...values, id: Math.max(0, ...draft.rooms.map(value => value.id)) + 1,
            isAvailable: values.status === 'available', createdAt: new Date(NOW) };
          draft.rooms.push(saved); return saved;
        },
        async updateRoom({ roomId, ...values }) {
          fail('updateRoom'); calls.changes.push('updateRoom');
          const saved = draft.rooms.find(value => value.id === roomId);
          Object.assign(saved, values, { isAvailable: values.status === 'available' }); return saved;
        },
        async listBookings({ filters, at }) {
          fail('listBookings');
          const officeNow = Date.parse(at) + 6 * 3600_000;
          return draft.bookings.filter(value => {
            const end = Date.parse(value.date + 'T00:00:00Z') + storedTimeMicroseconds(value.endTime) / 1000;
            const order = filters.cursor ? value.date.localeCompare(filters.cursor.date)
              || storedTimeMicroseconds(value.startTime) - storedTimeMicroseconds(filters.cursor.startTime) || value.id - filters.cursor.id : 1;
            return (filters.status === null ? value.status !== 'cancelled' : value.status === filters.status)
              && (filters.roomId === null || value.roomId === filters.roomId)
              && (filters.period === null || (filters.period === 'past' ? end < officeNow : end >= officeNow)) && order > 0;
          }).sort((a, b) => a.date.localeCompare(b.date) || storedTimeMicroseconds(a.startTime) - storedTimeMicroseconds(b.startTime) || a.id - b.id)
            .slice(0, filters.limit + 1).map(value => readBooking(value.id));
        },
        async findBooking(id) { return readBooking(id); },
        async findBookingRoom(id) { const row = draft.bookings.find(value => value.id === id); return row ? { id, roomId: row.roomId } : null; },
        async lockBooking(id) { return structuredClone(draft.bookings.find(value => value.id === id) ?? null); },
        async hasOverlappingBooking(values) {
          return draft.bookings.some(value => value.roomId === values.roomId && value.date === values.date && value.status !== 'cancelled'
            && storedTimeMicroseconds(value.startTime) < storedTimeMicroseconds(values.endTime) && storedTimeMicroseconds(value.endTime) > storedTimeMicroseconds(values.startTime));
        },
        async insertBooking({ organizerId, ...values }) {
          fail('insertBooking'); calls.changes.push('insertBooking');
          const saved = { ...values, id: Math.max(0, ...draft.bookings.map(value => value.id)) + 1,
            bookedById: organizerId, status: 'scheduled', createdAt: new Date(NOW) };
          draft.bookings.push(saved); return saved;
        },
        async cancelBooking({ bookingId, roomId, previousStatus }) {
          fail('cancelBooking'); calls.changes.push('cancelBooking');
          const row = draft.bookings.find(value => value.id === bookingId);
          assert.equal(row.roomId, roomId); assert.equal(row.status, previousStatus); row.status = 'cancelled';
        },
      });
      fail('commit'); Object.assign(state, draft); calls.events.push('commit'); return result;
    } catch (error) { calls.events.push('rollback'); throw error; }
  } };
  const service = createRoomApiService({ now: () => NOW, sessions: { async verifySession(token) {
    calls.tokens.push(token);
    if (token !== TOKEN) throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Sign in again.');
    return { user };
  } }, buildRepository() { calls.builds++; return repository; } });
  const server = createApp({ apiRouter: createRoomRouter({ rooms: { ...service, ...suppliedService }, bookingLimit, cancellationLimit, managementLimit }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections(); await stopped;
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = (path, { method = 'GET', body = {}, headers = {} } = {}) => fetch(base + '/api' + path, {
    method, headers: { Cookie: ACCESS_COOKIE + '=' + TOKEN,
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' }), ...headers },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(5000),
  });
  return { state, calls, request };
}

module.exports = { fixture, ID, OTHER, PRIVATE, NOW, room, booking, roomInput, bookingInput, actor, profile };
