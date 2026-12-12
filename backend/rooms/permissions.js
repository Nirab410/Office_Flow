const { AppError, ERROR_CODES } = require('../lib/app-error');

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ROLES = new Set(['admin', 'manager', 'hr', 'employee']);
const isUserId = value => typeof value === 'string' && value.length === 36 && UUID_PATTERN.test(value);

function forbidden() {
  return new AppError(ERROR_CODES.FORBIDDEN, 'You do not have permission to perform this room or booking action.');
}

/** Internal policies require a verified server user and fresh database facts, never request-body roles. */
function requireActor(actor) {
  if (!actor || typeof actor !== 'object' || Array.isArray(actor) || !isUserId(actor.id)) {
    throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in to access meeting rooms.');
  }
  if (actor.active !== true || !ROLES.has(actor.role)) throw forbidden();
}

function requireBooking(booking) {
  if (!booking || typeof booking !== 'object' || Array.isArray(booking)) {
    throw new AppError(ERROR_CODES.NOT_FOUND, 'Booking not found.');
  }
}

function assertCanReadRooms(actor) {
  requireActor(actor);
}

function assertCanBookRoom(actor) {
  requireActor(actor);
}

function assertCanReadBooking(actor, booking) {
  requireActor(actor);
  requireBooking(booking);
  // The current screen intentionally shares the team's reservation schedule with all signed-in roles.
}

function assertCanManageRooms(actor) {
  requireActor(actor);
  if (!['admin', 'manager'].includes(actor.role)) throw forbidden();
}

function assertCanCancelBooking(actor, booking) {
  requireActor(actor);
  requireBooking(booking);
  // bookedById must be resolved from meetings.organizer_id, not employees.id or a supplied display name.
  const ownsBooking = isUserId(booking.bookedById) && booking.bookedById.toLowerCase() === actor.id.toLowerCase();
  if (!ownsBooking && !['admin', 'manager'].includes(actor.role)) throw forbidden();
}

/** Room existence/availability must be loaded and locked by the future transaction service. */
function assertRoomBookable(room) {
  if (!room || typeof room !== 'object' || Array.isArray(room)) {
    throw new AppError(ERROR_CODES.NOT_FOUND, 'Meeting room not found.');
  }
  if (room.isAvailable !== true) {
    throw new AppError(ERROR_CODES.CONFLICT, 'This room is not available for booking.', {
      roomId: 'This room is not available for booking.',
    });
  }
}

module.exports = { assertCanReadRooms, assertCanBookRoom, assertCanReadBooking,
  assertCanManageRooms, assertCanCancelBooking, assertRoomBookable };
