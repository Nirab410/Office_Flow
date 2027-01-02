export const ID = '00000000-0000-4000-8000-000000000010';
export const OTHER = '00000000-0000-4000-8000-000000000001';
export const user = { id: ID, name: 'Ayesha', role: 'employee', active: true };
export const room = (id = 1, values = {}) => ({ id, name: id === 1 ? 'Summit' : 'Room ' + id, location: 'Floor 2', capacity: 8,
  amenities: 'Display', status: 'available', createdAt: '2026-12-20T04:00:00.000Z', ...values });
export const booking = (id = 10, values = {}) => ({ id, roomId: 1, roomName: 'Summit', bookedById: ID, bookedBy: 'Ayesha',
  date: '2099-01-10', startTime: '09:00', endTime: '10:00', purpose: 'Planning', status: 'scheduled', createdAt: '2027-01-02T12:00:00.000Z', ...values });
export const roomPage = (rooms = [room()], pagination = {}) => ({ rooms, pagination: { limit: 20, hasMore: false, nextAfterId: null, ...pagination } });
export const bookingPage = (bookings = [booking()], pagination = {}) => ({ bookings, pagination: { limit: 20, hasMore: false, nextCursor: null, ...pagination } });
export const roomInput = { name: ' Studio ', location: ' Floor 3 ', capacity: '12', amenities: ' Whiteboard ', status: 'available' };
export const bookingInput = { roomId: 1, date: '2099-01-11', startTime: '10:00', endTime: '11:00', purpose: ' New planning ' };
