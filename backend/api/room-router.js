const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { ACCESS_COOKIE } = require('./session-cookies');
const { requireBrowserJson, LOCAL_FRONTEND_ORIGINS } = require('./browser-requests');
const { AppError, ERROR_CODES } = require('../lib/app-error');
const { toPublicRoom } = require('../rooms/public-room');
const { toPublicBooking } = require('../rooms/public-booking');
const { encodeBookingCursor } = require('../rooms/booking-cursor');
const { storedTimeMicroseconds } = require('../rooms/calendar');

function unavailable(cause) {
  return new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Room services are temporarily unavailable. Please try again later.', {}, { cause });
}
function timestamp(value) {
  if (value === null) return null;
  if (typeof value !== 'string') throw new Error('Invalid timestamp.');
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) throw new Error('Invalid timestamp.');
  return parsed;
}
function roomDto(room) {
  if (![null, 'available', 'maintenance'].includes(room?.status)) throw new Error('Invalid room status.');
  return toPublicRoom({ ...room, isAvailable: room.status === null ? null : room.status === 'available', createdAt: timestamp(room.createdAt) });
}
function bookingDto(booking) { return toPublicBooking({ ...booking, createdAt: timestamp(booking?.createdAt) }); }
function resultDto(result, key, map) {
  try { return { [key]: map(result?.[key]) }; }
  catch (cause) { throw unavailable(cause); }
}
function pageDto(result, key) {
  try {
    const list = result?.[key];
    const p = result?.pagination;
    if (!Array.isArray(list) || !Number.isInteger(p?.limit) || p.limit < 1 || p.limit > 100
      || list.length > p.limit || typeof p.hasMore !== 'boolean' || (p.hasMore && list.length !== p.limit)) throw new Error('Invalid page.');
    const rows = list.map(key === 'rooms' ? roomDto : bookingDto);
    const cursorKey = key === 'rooms' ? 'nextAfterId' : 'nextCursor';
    const lastCursor = p.hasMore ? key === 'rooms' ? rows.at(-1).id : encodeBookingCursor(rows.at(-1)) : null;
    if (p[cursorKey] !== lastCursor) throw new Error('Invalid page cursor.');
    for (let i = 1; i < rows.length; i++) {
      const previous = rows[i - 1], row = rows[i];
      const order = key === 'rooms' ? row.id - previous.id : row.date.localeCompare(previous.date)
        || storedTimeMicroseconds(row.startTime) - storedTimeMicroseconds(previous.startTime) || row.id - previous.id;
      if (order <= 0) throw new Error('Invalid page order.');
    }
    return { [key]: rows, pagination: { limit: p.limit, hasMore: p.hasMore, [cursorKey]: lastCursor } };
  } catch (cause) { throw unavailable(cause); }
}

function createRoomRouter({ rooms, allowedOrigins = LOCAL_FRONTEND_ORIGINS, bookingLimit = 30, cancellationLimit = 60, managementLimit = 30 } = {}) {
  const methods = ['listRooms', 'getRoom', 'createRoom', 'updateRoom', 'listBookings', 'getBooking', 'createBooking', 'cancelBooking'];
  if (!rooms || methods.some(method => typeof rooms[method] !== 'function')) throw new TypeError('All room and booking services are required.');
  const guard = requireBrowserJson(allowedOrigins);
  function limiter(limit, message) {
    if (!Number.isInteger(limit) || limit < 1) throw new TypeError('Positive room API limits are required.');
    return rateLimit({ limit, windowMs: 15 * 60 * 1000, standardHeaders: true, legacyHeaders: false,
      handler(_req, _res, next) { next(new AppError(ERROR_CODES.RATE_LIMITED, message)); },
    });
  }
  const bookingLimiter = limiter(bookingLimit, 'Too many booking attempts. Please try again later.');
  const cancelLimiter = limiter(cancellationLimit, 'Too many cancellation attempts. Please try again later.');
  const manageLimiter = limiter(managementLimit, 'Too many room management attempts. Please try again later.');
  const router = express.Router();
  const token = req => req.cookies?.[ACCESS_COOKIE];
  router.get('/rooms', async (req, res) => res.json(pageDto(await rooms.listRooms(token(req), req.query), 'rooms')));
  router.get('/rooms/:roomId', async (req, res) => res.json(resultDto(await rooms.getRoom(token(req), req.params.roomId), 'room', roomDto)));
  router.post('/rooms', guard, manageLimiter, async (req, res) => res.status(201).json(resultDto(await rooms.createRoom(token(req), req.body), 'room', roomDto)));
  router.patch('/rooms/:roomId', guard, manageLimiter, async (req, res) => res.json(resultDto(await rooms.updateRoom(token(req), req.params.roomId, req.body), 'room', roomDto)));
  router.get('/room-bookings', async (req, res) => res.json(pageDto(await rooms.listBookings(token(req), req.query), 'bookings')));
  router.get('/room-bookings/:bookingId', async (req, res) => res.json(resultDto(await rooms.getBooking(token(req), req.params.bookingId), 'booking', bookingDto)));
  router.post('/room-bookings', guard, bookingLimiter, async (req, res) => res.status(201).json(resultDto(await rooms.createBooking(token(req), req.body), 'booking', bookingDto)));
  router.patch('/room-bookings/:bookingId/cancel', guard, cancelLimiter, async (req, res) => res.json(resultDto(await rooms.cancelBooking(token(req), req.params.bookingId), 'booking', bookingDto)));
  return router;
}

module.exports = { createRoomRouter };
