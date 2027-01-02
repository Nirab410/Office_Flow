import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './apiClient.js';
import { createRoomApi } from './roomApi.js';
import { bookingCursor, officeDateTime, storedTimeMicroseconds } from './roomTime.js';
import { ID, OTHER, user, room, booking, roomPage, bookingPage, roomInput, bookingInput } from '../test/roomFixtures.js';

const manager = { ...user, role: 'manager' };
const createdRoom = room(4, { name: 'Studio', location: 'Floor 3', capacity: 12, amenities: 'Whiteboard' });
const createdBooking = booking(20, { ...bookingInput, purpose: 'New planning' });
const authentication = () => ({ loadSession: vi.fn().mockResolvedValue(manager) });
afterEach(() => vi.useRealTimers());

describe('room reads and calendar contracts', () => {
  it('loads bounded room filters and strips server-only fields', async () => {
    const get = vi.fn().mockResolvedValue(roomPage([{ ...room(4), internal: 'hidden' }], { limit: 1 }));
    const result = await createRoomApi({ client: { get } }).listRooms({ status: 'available', afterId: 3, limit: 1, role: 'admin', owner: ID });
    expect(get.mock.calls[0][0]).toBe('/rooms?limit=1&status=available&afterId=3');
    expect(result.rooms).toEqual([room(4)]);
  });
  it('passes chronological booking cursors unchanged and checks returned page progress', async () => {
    const first = booking(10), cursor = bookingCursor(first);
    const get = vi.fn().mockResolvedValueOnce(bookingPage([first], { limit: 1, hasMore: true, nextCursor: cursor }))
      .mockResolvedValueOnce(bookingPage([booking(11)], { limit: 1 }));
    const api = createRoomApi({ client: { get } });
    expect((await api.listBookings({ period: 'all', limit: 1 })).pagination.nextCursor).toBe(cursor);
    await api.listBookings({ period: 'all', status: 'scheduled', roomId: 1, limit: 1, cursor, role: 'admin' });
    const query = new URL(get.mock.calls[1][0], 'http://localhost:5173').searchParams;
    expect(Object.fromEntries(query)).toEqual({ limit: '1', period: 'all', status: 'scheduled', roomId: '1', cursor });
  });
  it('preserves legacy precision and nullable history, including unavailable rooms', async () => {
    const legacyRoom = room(1, { status: null, location: null, amenities: '', createdAt: null });
    const legacyBooking = booking(10, { roomId: null, roomName: null, bookedById: null, bookedBy: null,
      startTime: '23:00:00.000001', endTime: '24:00', status: null, createdAt: null });
    const get = vi.fn().mockResolvedValueOnce({ room: legacyRoom }).mockResolvedValueOnce({ booking: legacyBooking });
    const api = createRoomApi({ client: { get } });
    expect(await api.getRoom(1)).toEqual(legacyRoom);
    expect(await api.getBooking(10)).toEqual(legacyBooking);
  });
  it('uses the Dhaka date/minute and preserves microseconds without allowing invalid end times', () => {
    expect(officeDateTime(Date.UTC(2027, 0, 2, 18, 1))).toEqual({ date: '2027-01-03', time: '00:01' });
    expect(storedTimeMicroseconds('10:00:00.000001') - storedTimeMicroseconds('10:00')).toBe(1);
    expect(storedTimeMicroseconds('24:00')).toBe(86_400_000_000);
    for (const value of ['24:00:00.000001', '24:01', '1:00', '10:60']) expect(storedTimeMicroseconds(value)).toBeNull();
  });
  it('renews an expired GET once and never renews an already-aborted request', async () => {
    const get = vi.fn().mockRejectedValueOnce(new ApiError('Expired.', { status: 401 })).mockResolvedValueOnce(roomPage());
    const auth = authentication(), api = createRoomApi({ client: { get }, authentication: auth });
    await api.listRooms(); expect(get).toHaveBeenCalledTimes(2); expect(auth.loadSession).toHaveBeenCalledTimes(1);
    const controller = new AbortController(); controller.abort();
    await expect(api.listRooms({}, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(get).toHaveBeenCalledTimes(2);
  });
  it.each([roomPage([room(), room()]), roomPage([room(1, { capacity: 0 })]), roomPage([], { hasMore: true, nextAfterId: 1 })])
  ('rejects malformed room pages', async result => {
    await expect(createRoomApi({ client: { get: vi.fn().mockResolvedValue(result) } }).listRooms()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it.each([bookingPage([booking(11), booking(10)]), bookingPage([booking(10, { endTime: '08:00' })]),
    bookingPage([booking(10, { bookedById: null, bookedBy: 'Invented' })])])('rejects malformed booking pages', async result => {
    await expect(createRoomApi({ client: { get: vi.fn().mockResolvedValue(result) } }).listBookings()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('surfaces setup/validation errors without automatic retries', async () => {
    const error = new ApiError('Invalid filters.', { status: 400, fieldErrors: { period: 'Choose a period.' } });
    const get = vi.fn().mockRejectedValue(error), auth = authentication();
    await expect(createRoomApi({ client: { get }, authentication: auth }).listBookings()).rejects.toBe(error);
    expect(get).toHaveBeenCalledTimes(1); expect(auth.loadSession).not.toHaveBeenCalled();
  });
});

describe('room writes', () => {
  it('creates rooms and bookings using only allowed JSON fields after checking the session', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ room: createdRoom }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ booking: createdBooking }), { status: 201 }));
    const auth = authentication(), api = createRoomApi({ client: createApiClient('/api', fetcher), authentication: auth });
    expect(await api.createRoom({ ...roomInput, role: 'admin', isAvailable: false }, { expectedUserId: ID })).toEqual(createdRoom);
    expect(await api.createBooking({ ...bookingInput, bookedById: OTHER, status: 'cancelled' }, { expectedUserId: ID })).toEqual(createdBooking);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ name: 'Studio', location: 'Floor 3', capacity: 12, amenities: 'Whiteboard', status: 'available' });
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ ...bookingInput, purpose: 'New planning' });
    expect(fetcher.mock.calls[1][1]).toMatchObject({ method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' } });
    expect(auth.loadSession).toHaveBeenCalledTimes(2);
  });
  it('edits a room and cancels a booking through PATCH without accepting a claimed organizer', async () => {
    const patch = vi.fn().mockResolvedValueOnce({ room: { ...createdRoom, id: 1 } }).mockResolvedValueOnce({ booking: booking(10, { status: 'cancelled' }) });
    const api = createRoomApi({ client: { patch }, authentication: authentication() });
    await api.updateRoom(1, roomInput, { expectedUserId: ID });
    await api.cancelBooking(10, { expectedUserId: ID, expectedOrganizerId: OTHER });
    expect(patch.mock.calls[0][0]).toBe('/rooms/1');
    expect(patch).toHaveBeenLastCalledWith('/room-bookings/10/cancel', {}, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });
  it.each(['employee', 'hr', 'manager', 'admin'])('allows %s booking without an employee onboarding record', async role => {
    const post = vi.fn().mockResolvedValue({ booking: createdBooking });
    const api = createRoomApi({ client: { post }, authentication: { loadSession: vi.fn().mockResolvedValue({ ...user, role }) } });
    await api.createBooking(bookingInput); expect(post).toHaveBeenCalledTimes(1);
  });
  it.each(['employee', 'hr'])('denies %s management and foreign cancellation before sending', async role => {
    const post = vi.fn(), patch = vi.fn();
    const api = createRoomApi({ client: { post, patch }, authentication: { loadSession: vi.fn().mockResolvedValue({ ...user, role }) } });
    await expect(api.createRoom(roomInput)).rejects.toMatchObject({ status: 403, outcomeUnknown: false });
    await expect(api.updateRoom(1, roomInput)).rejects.toMatchObject({ status: 403, outcomeUnknown: false });
    await expect(api.cancelBooking(10, { expectedOrganizerId: OTHER })).rejects.toMatchObject({ status: 403, outcomeUnknown: false });
    expect(post).not.toHaveBeenCalled(); expect(patch).not.toHaveBeenCalled();
  });
  it('permits owner cancellation but stops changed/missing sessions, outages and invalid IDs before a write', async () => {
    const patch = vi.fn().mockResolvedValue({ booking: booking(10, { status: 'cancelled' }) }), auth = authentication();
    auth.loadSession.mockResolvedValueOnce(user).mockResolvedValueOnce(null).mockResolvedValueOnce({ ...user, id: OTHER })
      .mockRejectedValueOnce(new ApiError('Auth unavailable.', { status: 503 }));
    const api = createRoomApi({ client: { patch }, authentication: auth });
    await api.cancelBooking(10, { expectedUserId: ID, expectedOrganizerId: ID });
    for (let i = 0; i < 3; i++) await expect(api.cancelBooking(10, { expectedUserId: ID })).rejects.toMatchObject({ outcomeUnknown: false });
    await expect(api.cancelBooking(0)).rejects.toMatchObject({ status: 400, outcomeUnknown: false });
    expect(patch).toHaveBeenCalledTimes(1);
  });
  it.each([400, 401, 403, 404, 409, 429])('does not replay rejected HTTP %s writes or discard field errors', async status => {
    const post = vi.fn().mockRejectedValue(new ApiError('Please check the booking.', { status, fieldErrors: { form: 'Time conflict.' } }));
    const auth = authentication(), api = createRoomApi({ client: { post }, authentication: auth });
    await expect(api.createBooking(bookingInput)).rejects.toMatchObject({ status, fieldErrors: { form: 'Time conflict.' }, outcomeUnknown: false });
    expect(post).toHaveBeenCalledTimes(1); expect(auth.loadSession).toHaveBeenCalledTimes(1);
  });
  it.each([new ApiError('Offline.', { code: 'NETWORK_ERROR' }), new ApiError('Unavailable.', { status: 503 })])
  ('requires checking data after an uncertain booking without retrying', async error => {
    const post = vi.fn().mockRejectedValue(error), api = createRoomApi({ client: { post }, authentication: authentication() });
    await expect(api.createBooking(bookingInput)).rejects.toMatchObject({ outcomeUnknown: true }); expect(post).toHaveBeenCalledTimes(1);
  });
  it('rejects incomplete, wrong-owner or mismatched saved results as uncertain', async () => {
    const post = vi.fn().mockResolvedValueOnce({ booking: { ...createdBooking, bookedById: OTHER } }).mockResolvedValueOnce({ room: { ...createdRoom, name: 'Wrong room' } });
    const patch = vi.fn().mockResolvedValueOnce({ booking: booking(11, { status: 'cancelled' }) });
    const api = createRoomApi({ client: { post, patch }, authentication: authentication() });
    await expect(api.createBooking(bookingInput)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', outcomeUnknown: true });
    await expect(api.createRoom(roomInput)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', outcomeUnknown: true });
    await expect(api.cancelBooking(10)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', outcomeUnknown: true });
  });
  it('bounds writes and marks a timed-out cancellation uncertain without replay', async () => {
    vi.useFakeTimers();
    const patch = vi.fn((_path, _body, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Timed out.', 'AbortError')))));
    const api = createRoomApi({ client: { patch }, authentication: authentication() });
    const rejected = expect(api.cancelBooking(10)).rejects.toMatchObject({ code: 'TIMEOUT', outcomeUnknown: true });
    await vi.advanceTimersByTimeAsync(15_000); await rejected; expect(patch).toHaveBeenCalledTimes(1);
  });
});
