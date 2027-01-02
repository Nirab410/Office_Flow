import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { roomApi } from '../services/roomApi.js';
import { bookingCursor } from '../services/roomTime.js';
import { ID, OTHER, user, room, booking, roomPage, bookingPage } from '../test/roomFixtures.js';
import MeetingRooms from './MeetingRooms.jsx';

vi.mock('../services/roomApi.js', async importOriginal => ({ ...await importOriginal(), roomApi: { listRooms: vi.fn(), listBookings: vi.fn() } }));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function renderPage(identity = user) {
  const tree = account => <AuthContext.Provider value={{ currentUser: account }}><MeetingRooms /></AuthContext.Provider>;
  const view = render(tree(identity)); return { ...view, setUser(account) { view.rerender(tree(account)); } };
}
beforeEach(() => { vi.resetAllMocks(); roomApi.listRooms.mockResolvedValue(roomPage()); roomApi.listBookings.mockResolvedValue(bookingPage()); });

describe('database room catalog and shared schedule', () => {
  it('shows server room/booking data without reading or mutating browser demo collections', async () => {
    localStorage.setItem('officeflow:rooms', JSON.stringify([{ name: 'Old browser room' }]));
    localStorage.setItem('officeflow:bookings', '[]');
    const before = localStorage.getItem('officeflow:rooms');
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Summit' })).toBeInTheDocument();
    const row = (await screen.findByText('Planning')).closest('tr');
    expect(within(row).getByText('2099-01-10')).toHaveAttribute('datetime', '2099-01-10');
    expect(within(row).getByText('09:00 – 10:00')).toBeInTheDocument();
    expect(screen.queryByText('Old browser room')).not.toBeInTheDocument();
    expect(localStorage.getItem('officeflow:rooms')).toBe(before);
    expect(localStorage.getItem('officeflow:bookings')).toBe('[]');
    expect(roomApi.listRooms).toHaveBeenCalledWith(expect.objectContaining({ limit: 20 }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('preserves nullable history and microseconds with truthful unavailable fallbacks', async () => {
    roomApi.listRooms.mockResolvedValue(roomPage([room(1, { status: null, location: null, createdAt: null })]));
    roomApi.listBookings.mockResolvedValue(bookingPage([booking(10, { roomId: null, roomName: null, bookedById: null, bookedBy: null,
      startTime: '23:00:00.000001', endTime: '24:00', createdAt: null, status: null })]));
    renderPage();
    expect(await screen.findByText('Unavailable')).toBeInTheDocument();
    expect(screen.getByText('Location unavailable')).toBeInTheDocument();
    expect(await screen.findByText('Room removed')).toBeInTheDocument();
    expect(screen.getByText('Organizer unavailable')).toBeInTheDocument();
    expect(screen.getByText('Status unavailable')).toBeInTheDocument();
    expect(screen.getByText('23:00:00.000001 – 24:00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cancel reservation/ })).not.toBeInTheDocument();
  });

  it.each(['employee', 'hr'])('keeps management hidden from %s while sharing other organizers’ reservations', async role => {
    roomApi.listBookings.mockResolvedValue(bookingPage([booking(10, { bookedById: OTHER, bookedBy: 'Hasan' })]));
    renderPage({ ...user, role });
    expect(await screen.findByText('Hasan')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add room' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Summit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cancel reservation/ })).not.toBeInTheDocument();
  });

  it('loads catalog and reservations independently and retries only the failed read', async () => {
    roomApi.listRooms.mockRejectedValueOnce(new ApiError('Catalog unavailable.', { status: 503 }));
    renderPage();
    expect(await screen.findByText('Catalog unavailable.')).toBeInTheDocument();
    expect(await screen.findByText('Planning')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry rooms' }));
    expect(await screen.findByRole('heading', { name: 'Summit' })).toBeInTheDocument();
    expect(roomApi.listBookings).toHaveBeenCalledTimes(1);
  });

  it('shows real loading and valid empty responses without fallback rooms', async () => {
    const pending = deferred(); roomApi.listRooms.mockReturnValueOnce(pending.promise);
    roomApi.listBookings.mockResolvedValue(bookingPage([]));
    renderPage();
    expect(screen.getByText('Loading meeting rooms...')).toBeInTheDocument();
    expect(await screen.findByText('No reservations match the selected filters.')).toBeInTheDocument();
    await act(async () => pending.resolve(roomPage([])));
    expect(await screen.findByText('No rooms match the selected availability.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next rooms page' })).toBeDisabled();
  });

  it('sends availability, period, status and room filters to the server without local sorting or hidden date conversion', async () => {
    renderPage(); await screen.findByText('Planning');
    fireEvent.change(screen.getByLabelText('Room availability filter'), { target: { value: 'maintenance' } });
    await waitFor(() => expect(roomApi.listRooms).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'maintenance' }), expect.anything()));
    fireEvent.change(screen.getByLabelText('Reservation period'), { target: { value: 'past' } });
    await waitFor(() => expect(roomApi.listBookings).toHaveBeenLastCalledWith(expect.objectContaining({ period: 'past' }), expect.anything()));
    fireEvent.change(screen.getByLabelText('Reservation status'), { target: { value: 'cancelled' } });
    await waitFor(() => expect(roomApi.listBookings).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'cancelled', period: 'past' }), expect.anything()));
    fireEvent.change(screen.getByLabelText('Reservation room'), { target: { value: '1' } });
    await waitFor(() => expect(roomApi.listBookings).toHaveBeenLastCalledWith(expect.objectContaining({ roomId: '1' }), expect.anything()));
  });

  it('navigates ascending room pages independently of the schedule', async () => {
    const first = roomPage(Array.from({ length: 20 }, (_, i) => room(i + 1)), { hasMore: true, nextAfterId: 20 });
    roomApi.listRooms.mockResolvedValueOnce(first).mockResolvedValueOnce(roomPage([room(21)])).mockResolvedValueOnce(first);
    renderPage(); await screen.findByRole('heading', { name: 'Room 20' });
    fireEvent.click(screen.getByRole('button', { name: 'Next rooms page' }));
    expect(await screen.findByRole('heading', { name: 'Room 21' })).toBeInTheDocument();
    expect(roomApi.listRooms).toHaveBeenNthCalledWith(2, expect.objectContaining({ afterId: 20 }), expect.anything());
    expect(roomApi.listBookings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Previous rooms page' }));
    expect(await screen.findByRole('heading', { name: 'Room 20' })).toBeInTheDocument();
  });

  it('passes opaque chronological reservation cursors and fetches the previous page afresh', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => booking(10 + i, { purpose: 'Reservation ' + (10 + i) }));
    const cursor = bookingCursor(rows.at(-1));
    roomApi.listBookings.mockResolvedValueOnce(bookingPage(rows, { hasMore: true, nextCursor: cursor }))
      .mockResolvedValueOnce(bookingPage([booking(30, { purpose: 'Page two' })])).mockResolvedValueOnce(bookingPage(rows, { hasMore: true, nextCursor: cursor }));
    renderPage(); await screen.findByText('Reservation 29');
    fireEvent.click(screen.getByRole('button', { name: 'Next reservations page' }));
    expect(await screen.findByText('Page two')).toBeInTheDocument();
    expect(roomApi.listBookings).toHaveBeenNthCalledWith(2, expect.objectContaining({ cursor }), expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Previous reservations page' }));
    expect(await screen.findByText('Reservation 29')).toBeInTheDocument();
    expect(roomApi.listBookings).toHaveBeenNthCalledWith(3, expect.objectContaining({ cursor: undefined }), expect.anything());
  });

  it('ignores stale responses after filters change and aborts the obsolete read', async () => {
    const pending = deferred(); roomApi.listRooms.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(roomPage([room(2, { status: 'maintenance' })]));
    renderPage(); fireEvent.change(screen.getByLabelText('Room availability filter'), { target: { value: 'maintenance' } });
    expect(await screen.findByRole('heading', { name: 'Room 2' })).toBeInTheDocument();
    expect(roomApi.listRooms.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => pending.resolve(roomPage([room(1, { name: 'Stale room' })])));
    expect(screen.queryByRole('heading', { name: 'Stale room' })).not.toBeInTheDocument();
  });

  it('clears rows and filters on account/role changes and ignores the old account’s response', async () => {
    const pending = deferred(); roomApi.listBookings.mockReturnValueOnce(pending.promise);
    const view = renderPage(); await screen.findByRole('heading', { name: 'Summit' });
    roomApi.listRooms.mockResolvedValueOnce(roomPage([])); roomApi.listBookings.mockResolvedValueOnce(bookingPage([]));
    view.setUser({ ...user, id: OTHER, role: 'hr' });
    await screen.findByText('No reservations match the selected filters.');
    await act(async () => pending.resolve(bookingPage([booking(10, { purpose: 'Old account response' })])));
    expect(screen.queryByText('Old account response')).not.toBeInTheDocument();
    expect(roomApi.listBookings.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('offers sign-in after session expiry and refreshes both reads on demand', async () => {
    roomApi.listBookings.mockRejectedValueOnce(new ApiError('Session ended.', { status: 401 }));
    renderPage(); expect(await screen.findByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh rooms and reservations' }));
    expect(await screen.findByText('Planning')).toBeInTheDocument();
    expect(roomApi.listRooms).toHaveBeenCalledTimes(2); expect(roomApi.listBookings).toHaveBeenCalledTimes(2);
  });

  it('does not read room data without an authenticated user', () => {
    renderPage(null); expect(screen.getByText('Sign in to view meeting rooms.')).toBeInTheDocument();
    expect(roomApi.listRooms).not.toHaveBeenCalled(); expect(roomApi.listBookings).not.toHaveBeenCalled();
  });
});
