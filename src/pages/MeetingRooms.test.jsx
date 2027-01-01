/**
 * MeetingRooms.test.jsx — Tests for room management, booking validation and cancellation.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { useEffect } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MeetingRooms from './MeetingRooms.jsx';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import { useAuth } from '../context/AuthContext.jsx';

/**
 * Sign in a fixed user with the given role and render the page.
 */
function Page({ role = 'employee' }) {
  const { login } = useAuth();
  useEffect(() => login({ id: 'employee-1', name: 'Ayesha Rahman', role }), [login, role]);
  return <MeetingRooms />;
}

/**
 * Fill the booking modal with a valid future reservation.
 */
function fillBooking(purpose = 'Planning meeting') {
  fireEvent.change(screen.getByLabelText('Room'), { target: { value: 'room-1' } });
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2099-12-15' } });
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '10:00' } });
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '11:00' } });
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: purpose } });
}

describe('MeetingRooms', () => {
  beforeEach(() => {
    // The fixed December seed bookings must stay future records in these scenarios.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T04:00:00Z'));
    localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it.each(['admin', 'manager'])('lets %s add and edit persisted rooms with maintenance status', async (role) => {
    const page = render(<AuthProvider><Page role={role} /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Add room' }));
    fireEvent.change(screen.getByLabelText('Room name'), { target: { value: 'Studio' } });
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'Floor 2' } });
    fireEvent.change(screen.getByLabelText('Capacity'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save room' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Capacity must be a positive integer.');
    fireEvent.change(screen.getByLabelText('Capacity'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Amenities'), { target: { value: 'Whiteboard' } });
    fireEvent.change(screen.getByLabelText('Room status'), { target: { value: 'Maintenance' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save room' }));
    const card = screen.getByRole('heading', { name: 'Studio' }).closest('.card');
    expect(within(card).getByText('Maintenance')).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Edit Studio' }));
    fireEvent.change(screen.getByLabelText('Room status'), { target: { value: 'Available' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save room' }));
    page.unmount();
    render(<AuthProvider><Page role={role} /></AuthProvider>);
    const saved = (await screen.findByRole('heading', { name: 'Studio' })).closest('.card');
    expect(within(saved).getByText('Available')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Book a room' }));
    expect(within(screen.getByLabelText('Room')).getByText(/Studio/)).toBeInTheDocument();
  });

  it.each(['employee', 'hr'])('keeps room management hidden from %s', async (role) => {
    render(<AuthProvider><Page role={role} /></AuthProvider>);
    await screen.findByRole('heading', { name: 'Meeting Room Booking' });
    expect(screen.queryByRole('button', { name: 'Add room' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Summit Room' })).not.toBeInTheDocument();
  });

  it('separates past reservations and sorts upcoming bookings chronologically', async () => {
    localStorage.setItem('officeflow:bookings', JSON.stringify([
      { id: 'late', roomId: 'room-1', roomName: 'Summit Room', date: '2099-12-20', startTime: '15:00', endTime: '16:00', purpose: 'Later booking' },
      { id: 'past', roomId: 'room-1', roomName: 'Summit Room', date: '2000-01-01', startTime: '09:00', endTime: '10:00', purpose: 'Past booking' },
      { id: 'early', roomId: 'room-1', roomName: 'Summit Room', date: '2099-12-20', startTime: '09:00', endTime: '10:00', purpose: 'Earlier booking' },
    ]));
    render(<AuthProvider><Page /></AuthProvider>);
    await screen.findByRole('heading', { name: 'Upcoming reservations' });
    expect(screen.queryByText('Past booking')).not.toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Earlier booking');
    expect(rows[1]).toHaveTextContent('Later booking');
    fireEvent.change(screen.getByRole('combobox', { name: 'Reservation period' }), { target: { value: 'Past' } });
    expect(screen.getByText('Past booking')).toBeInTheDocument();
    expect(screen.queryByText('Earlier booking')).not.toBeInTheDocument();
  });

  it('validates required fields and excludes maintenance rooms', async () => {
    render(<AuthProvider><Page /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Book a room' }));
    fireEvent.submit(screen.getByLabelText('Room').closest('form'));
    expect(screen.getByText('Date is required.')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Room')).queryByText(/Board Room/)).not.toBeInTheDocument();
  });

  it('books a room, blocks overlap, and cancels the owned booking', async () => {
    render(<AuthProvider><Page /></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Book a room' }));
    fillBooking();
    fireEvent.submit(screen.getByLabelText('Room').closest('form'));
    const booking = await screen.findByText('Planning meeting');
    expect(booking).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Book a room' }));
    fillBooking('Conflicting meeting');
    fireEvent.submit(screen.getByLabelText('Room').closest('form'));
    expect(screen.getByText('This room is already booked for the selected time.')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(booking.closest('tr')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Planning meeting')).not.toBeInTheDocument();
    expect(screen.getByText('Project planning')).toBeInTheDocument();
  });
});
