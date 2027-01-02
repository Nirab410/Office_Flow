import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { roomApi } from '../services/roomApi.js';
import { toast } from 'react-toastify';
import { ID, OTHER, user, room, booking, roomPage, bookingPage, bookingInput } from '../test/roomFixtures.js';
import MeetingRooms from './MeetingRooms.jsx';

vi.mock('../services/roomApi.js', async importOriginal => ({ ...await importOriginal(), roomApi: {
  listRooms: vi.fn(), listBookings: vi.fn(), getRoom: vi.fn(), createRoom: vi.fn(), updateRoom: vi.fn(), createBooking: vi.fn(), cancelBooking: vi.fn(),
} }));
vi.mock('react-toastify', () => ({ toast: { success: vi.fn() } }));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function renderPage(identity = user) {
  const tree = account => <AuthContext.Provider value={{ currentUser: account }}><MeetingRooms /></AuthContext.Provider>;
  const view = render(tree(identity)); return { ...view, setUser(account) { view.rerender(tree(account)); } };
}
async function openBooking() {
  fireEvent.click(await screen.findByRole('button', { name: 'Book a room' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Book a room' }));
  await dialog.findByRole('option', { name: /Summit · 8 people/ });
  return dialog;
}
function fillBooking(dialog) {
  for (const [label, value] of [['Room', '1'], ['Date', bookingInput.date], ['Start time', bookingInput.startTime], ['End time', bookingInput.endTime], ['Purpose', bookingInput.purpose]]) {
    fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  }
}
async function openRoom(edit = false) {
  fireEvent.click(await screen.findByRole('button', { name: edit ? 'Edit Summit' : 'Add room' }));
  await screen.findByLabelText('Room name');
  return within(screen.getByRole('dialog', { name: edit ? 'Edit room' : 'Add room' }));
}
function fillRoom(dialog) {
  for (const [label, value] of [['Room name', ' Studio '], ['Location', ' Floor 3 '], ['Capacity', '12'], ['Amenities', ' Whiteboard ']]) fireEvent.change(dialog.getByLabelText(label), { target: { value } });
}
async function openCancellation() {
  fireEvent.click(await screen.findByRole('button', { name: /^Cancel reservation/ }));
  return within(await screen.findByRole('dialog', { name: 'Cancel reservation' }));
}
beforeEach(() => {
  vi.resetAllMocks();
  roomApi.listRooms.mockImplementation(async filters => roomPage([room()], { limit: filters.limit }));
  roomApi.listBookings.mockResolvedValue(bookingPage());
  roomApi.getRoom.mockResolvedValue(room());
  roomApi.createRoom.mockImplementation(async input => room(4, input));
  roomApi.updateRoom.mockImplementation(async (id, input) => room(id, input));
  roomApi.createBooking.mockResolvedValue(booking(20, { ...bookingInput, purpose: 'New planning' }));
  roomApi.cancelBooking.mockResolvedValue(booking(10, { status: 'cancelled' }));
});

describe('real room booking', () => {
  it.each(['employee', 'hr', 'manager', 'admin'])('opens configured available room choices for %s without writing on open', async role => {
    renderPage({ ...user, role }); const dialog = await openBooking();
    expect(roomApi.listRooms).toHaveBeenCalledWith({ status: 'available', limit: 50, afterId: undefined }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(roomApi.createBooking).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(roomApi.createBooking).not.toHaveBeenCalled();
  });

  it('validates required fields and future ordered times before submitting', async () => {
    renderPage(); const dialog = await openBooking();
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm booking' }));
    expect(dialog.getByText('Select an available room from the loaded list.')).toBeInTheDocument();
    expect(dialog.getByText('Enter a valid date.')).toBeInTheDocument();
    expect(dialog.getByText('Meeting purpose is required.')).toBeInTheDocument();
    fillBooking(dialog);
    fireEvent.change(dialog.getByLabelText('Date'), { target: { value: '2000-01-01' } });
    fireEvent.change(dialog.getByLabelText('End time'), { target: { value: '09:00' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm booking' }));
    expect(dialog.getByText('Booking date cannot be in the past.')).toBeInTheDocument();
    expect(dialog.getByText('End time must be after start time.')).toBeInTheDocument();
    expect(roomApi.createBooking).not.toHaveBeenCalled();
  });

  it('books once, reloads the upcoming schedule, and does not persist a browser record', async () => {
    localStorage.setItem('officeflow:bookings', '[]'); renderPage(); await screen.findByText('Planning');
    fireEvent.change(screen.getByLabelText('Reservation period'), { target: { value: 'past' } });
    const dialog = await openBooking(); fillBooking(dialog);
    roomApi.listBookings.mockResolvedValueOnce(bookingPage([booking(20, { ...bookingInput, purpose: 'New planning' })]));
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm booking' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('New planning', { selector: 'td' })).toBeInTheDocument();
    expect(roomApi.createBooking).toHaveBeenCalledExactlyOnceWith({ ...bookingInput, purpose: 'New planning' }, { expectedUserId: ID });
    expect(screen.getByLabelText('Reservation period')).toHaveValue('upcoming');
    expect(localStorage.getItem('officeflow:bookings')).toBe('[]');
    expect(toast.success).toHaveBeenCalledWith('Meeting room booked.');
  });

  it('blocks duplicate booking and closing while a write is pending', async () => {
    const pending = deferred(); roomApi.createBooking.mockReturnValueOnce(pending.promise);
    renderPage(); const dialog = await openBooking(); fillBooking(dialog);
    const form = dialog.getByLabelText('Room').closest('form'); fireEvent.submit(form); fireEvent.submit(form);
    expect(roomApi.createBooking).toHaveBeenCalledTimes(1);
    expect(dialog.getByRole('button', { name: 'Booking...' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(dialog.getByLabelText('Purpose')).toBeDisabled();
    await act(async () => pending.resolve(booking(20, { ...bookingInput, purpose: 'New planning' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('loads additional available-room pages and keeps earlier choices', async () => {
    let availableCalls = 0;
    roomApi.listRooms.mockImplementation(async filters => {
      if (filters.limit !== 50) return roomPage();
      availableCalls++;
      return availableCalls === 1 ? roomPage(Array.from({ length: 50 }, (_, i) => room(i + 1)), { limit: 50, hasMore: true, nextAfterId: 50 }) : roomPage([room(51)], { limit: 50 });
    });
    renderPage(); const dialog = await openBooking();
    fireEvent.click(dialog.getByRole('button', { name: 'Load more available rooms' }));
    expect(await dialog.findByRole('option', { name: /Room 51 · 8 people/ })).toBeInTheDocument();
    expect(dialog.getByRole('option', { name: /Summit · 8 people/ })).toBeInTheDocument();
    expect(roomApi.listRooms).toHaveBeenLastCalledWith({ status: 'available', limit: 50, afterId: 50 }, expect.anything());
  });

  it('shows authoritative overlap errors without local success or automatic retries', async () => {
    roomApi.createBooking.mockRejectedValueOnce(new ApiError('Conflict.', { status: 409, fieldErrors: { form: 'This room is already booked for the selected time.' } }));
    renderPage(); const dialog = await openBooking(); fillBooking(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm booking' }));
    expect(await dialog.findByText('This room is already booked for the selected time.')).toBeInTheDocument();
    expect(dialog.getByLabelText('Purpose')).toHaveValue(bookingInput.purpose);
    expect(dialog.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();
    expect(roomApi.createBooking).toHaveBeenCalledTimes(1); expect(toast.success).not.toHaveBeenCalled();
  });

  it('handles an empty available-room catalog and picker failure without inventing choices', async () => {
    roomApi.listRooms.mockImplementation(async filters => filters.limit === 50 ? roomPage([], { limit: 50 }) : roomPage());
    renderPage(); fireEvent.click(await screen.findByRole('button', { name: 'Book a room' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Book a room' }));
    expect(await dialog.findByText(/No available rooms are configured/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Confirm booking' })).toBeDisabled();
  });

  it.each(['Refresh rooms and reservations', 'Close and refresh'])('checks an uncertain booking through %s without replay', async action => {
    roomApi.createBooking.mockRejectedValueOnce(Object.assign(new ApiError('Timed out.'), { outcomeUnknown: true }));
    renderPage(); const dialog = await openBooking(); fillBooking(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm booking' }));
    const check = await dialog.findByRole('button', { name: action });
    expect(dialog.getByRole('button', { name: 'Confirm booking' })).toBeDisabled();
    fireEvent.click(check); await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(roomApi.createBooking).toHaveBeenCalledTimes(1); expect(roomApi.listBookings).toHaveBeenCalledTimes(2);
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('room management', () => {
  it.each(['manager', 'admin'])('lets %s add a validated room and refetch both room cards and the schedule', async role => {
    renderPage({ ...user, role }); const dialog = await openRoom();
    fireEvent.click(dialog.getByRole('button', { name: 'Save room' }));
    expect(dialog.getByText('Enter name of at most 100 characters.')).toBeInTheDocument();
    expect(roomApi.createRoom).not.toHaveBeenCalled();
    fillRoom(dialog);
    fireEvent.change(dialog.getByLabelText('Capacity'), { target: { value: '0' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save room' }));
    expect(dialog.getByText('Capacity must be a positive whole number up to 2147483647.')).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Capacity'), { target: { value: '12' } });
    roomApi.listRooms.mockResolvedValueOnce(roomPage([room(4, { name: 'Studio' })]));
    fireEvent.click(dialog.getByRole('button', { name: 'Save room' }));
    expect(await screen.findByRole('heading', { name: 'Studio' })).toBeInTheDocument();
    expect(roomApi.createRoom).toHaveBeenCalledExactlyOnceWith({ name: 'Studio', location: 'Floor 3', capacity: 12, amenities: 'Whiteboard', status: 'available' }, { expectedUserId: ID });
    expect(roomApi.listBookings).toHaveBeenCalledTimes(2);
  });

  it('loads current details before editing and preserves reservations when marking maintenance', async () => {
    roomApi.getRoom.mockResolvedValueOnce(room(1, { name: 'Latest Summit' }));
    renderPage({ ...user, role: 'manager' }); const dialog = await openRoom(true);
    expect(dialog.getByLabelText('Room name')).toHaveValue('Latest Summit');
    expect(roomApi.getRoom).toHaveBeenCalledWith(1, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    fireEvent.change(dialog.getByLabelText('Room status'), { target: { value: 'maintenance' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save room' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(roomApi.updateRoom).toHaveBeenCalledExactlyOnceWith(1, expect.objectContaining({ name: 'Latest Summit', status: 'maintenance' }), { expectedUserId: ID });
    expect(await screen.findByText('Planning')).toBeInTheDocument();
  });

  it('preserves entered details after duplicate-name rejection', async () => {
    roomApi.createRoom.mockRejectedValueOnce(new ApiError('A room with this name already exists.', { status: 409, fieldErrors: { name: 'Choose another room name.' } }));
    renderPage({ ...user, role: 'manager' }); const dialog = await openRoom(); fillRoom(dialog);
    fireEvent.click(dialog.getByRole('button', { name: 'Save room' }));
    expect(await dialog.findByText('Choose another room name.')).toBeInTheDocument();
    expect(dialog.getByLabelText('Location')).toHaveValue(' Floor 3 ');
    expect(dialog.getByRole('button', { name: 'Save room' })).toBeEnabled();
    expect(roomApi.createRoom).toHaveBeenCalledTimes(1);
  });

  it('bounds room saves to one pending request and blocks normal closing', async () => {
    const pending = deferred(); roomApi.createRoom.mockReturnValueOnce(pending.promise);
    renderPage({ ...user, role: 'manager' }); const dialog = await openRoom(); fillRoom(dialog);
    const form = dialog.getByLabelText('Room name').closest('form'); fireEvent.submit(form); fireEvent.submit(form);
    expect(roomApi.createRoom).toHaveBeenCalledTimes(1);
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(dialog.getByLabelText('Room name')).toBeDisabled();
    await act(async () => pending.resolve(room(4))); await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('aborts a closed edit lookup and ignores its late response', async () => {
    const pending = deferred(); roomApi.getRoom.mockReturnValueOnce(pending.promise);
    renderPage({ ...user, role: 'manager' });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Summit' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Edit room' }));
    expect(dialog.getByRole('status')).toHaveTextContent('Loading room...');
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(roomApi.getRoom.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => pending.resolve(room()));
    expect(screen.queryByLabelText('Room name')).not.toBeInTheDocument();
  });
});

describe('reservation cancellation', () => {
  it.each(['employee', 'hr', 'manager', 'admin'])('uses ownership and management permissions for %s', async role => {
    roomApi.listBookings.mockResolvedValue(bookingPage([booking(), booking(11, { bookedById: OTHER, bookedBy: 'Hasan', purpose: 'Other planning' })]));
    renderPage({ ...user, role });
    const row = (await screen.findByText('Other planning')).closest('tr');
    expect(Boolean(within(row).queryByRole('button', { name: /^Cancel reservation/ }))).toBe(['manager', 'admin'].includes(role));
    const own = screen.getByText('Planning').closest('tr');
    expect(within(own).getByRole('button', { name: /^Cancel reservation/ })).toBeInTheDocument();
  });

  it('requires confirmation, retains cancelled history and reloads the active schedule', async () => {
    renderPage(); let dialog = await openCancellation();
    expect(roomApi.cancelBooking).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Keep reservation' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(roomApi.cancelBooking).not.toHaveBeenCalled();
    dialog = await openCancellation(); roomApi.listBookings.mockResolvedValueOnce(bookingPage([]));
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm cancellation' }));
    expect(await screen.findByText('No reservations match the selected filters.')).toBeInTheDocument();
    expect(roomApi.cancelBooking).toHaveBeenCalledExactlyOnceWith(10, { expectedUserId: ID, expectedOrganizerId: ID });
    roomApi.listBookings.mockResolvedValueOnce(bookingPage([booking(10, { status: 'cancelled' })]));
    fireEvent.change(screen.getByLabelText('Reservation status'), { target: { value: 'cancelled' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Cancelled', { selector: '.badge' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cancel reservation/ })).not.toBeInTheDocument();
  });

  it('blocks double cancellation and normal closing while pending', async () => {
    const pending = deferred(); roomApi.cancelBooking.mockReturnValueOnce(pending.promise);
    renderPage(); const dialog = await openCancellation(); const button = dialog.getByRole('button', { name: 'Confirm cancellation' });
    fireEvent.click(button); fireEvent.click(button);
    expect(roomApi.cancelBooking).toHaveBeenCalledTimes(1);
    expect(dialog.getByRole('button', { name: 'Keep reservation' })).toBeDisabled();
    await act(async () => pending.resolve(booking(10, { status: 'cancelled' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it.each([404, 409])('requires refreshing stale cancellation after HTTP %s', async status => {
    roomApi.cancelBooking.mockRejectedValueOnce(new ApiError('Reservation changed.', { status }));
    renderPage(); const dialog = await openCancellation(); fireEvent.click(dialog.getByRole('button', { name: 'Confirm cancellation' }));
    const check = await dialog.findByRole('button', { name: 'Refresh rooms and reservations' });
    expect(dialog.getByRole('button', { name: 'Confirm cancellation' })).toBeDisabled();
    fireEvent.click(check); await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(roomApi.cancelBooking).toHaveBeenCalledTimes(1); expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers sign-in for expired writes without retrying', async () => {
    roomApi.cancelBooking.mockRejectedValueOnce(new ApiError('Sign in again.', { status: 401 }));
    renderPage(); const dialog = await openCancellation(); fireEvent.click(dialog.getByRole('button', { name: 'Confirm cancellation' }));
    expect(await dialog.findByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
    expect(roomApi.cancelBooking).toHaveBeenCalledTimes(1);
  });

  it('drops old dialogs and callbacks after account/role changes', async () => {
    const pending = deferred(); roomApi.cancelBooking.mockReturnValueOnce(pending.promise);
    const view = renderPage(); const dialog = await openCancellation(); fireEvent.click(dialog.getByRole('button', { name: 'Confirm cancellation' }));
    view.setUser({ ...user, id: OTHER, role: 'hr' }); await screen.findByText('Planning');
    const count = roomApi.listBookings.mock.calls.length;
    await act(async () => pending.resolve(booking(10, { status: 'cancelled' })));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); expect(roomApi.listBookings).toHaveBeenCalledTimes(count);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
