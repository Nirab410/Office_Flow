/**
 * ShiftScheduling.test.jsx — Tests for shift assignment and the swap workflow.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import ShiftScheduling from './ShiftScheduling.jsx';
import { getTodayISO } from '../services/mockData.js';

const date = getTodayISO();
/**
 * Sign in as the given role/id and render the scheduler.
 */
function open(role = 'manager', id = 'manager-1') {
  sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id, name: 'Test User', role }));
  return render(<AuthProvider><ShiftScheduling /></AuthProvider>);
}
/**
 * Fill and submit the shift-assignment form.
 */
function assign(start = '09:00', end = '17:00', userId = 'employee-1') {
  for (const [label, value] of [['Employee', userId], ['Date', date], ['Start time', start], ['End time', end]]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Assign shift' }));
}
/**
 * Seed two non-overlapping shifts for two employees.
 */
function seed() {
  localStorage.setItem('officeflow:shifts', JSON.stringify([
    { id: 's1', userId: 'employee-1', userName: 'Ayesha Rahman', date, startTime: '09:00', endTime: '12:00' },
    { id: 's2', userId: 'employee-2', userName: 'Rafi Ahmed', date, startTime: '13:00', endTime: '17:00' },
  ]));
}
describe('ShiftScheduling', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
  it.each(['manager', 'hr', 'admin'])('%s assigns active employees and persists the roster', (role) => {
    open(role); assign();
    expect(screen.getByRole('table', { name: 'Shift roster' })).toHaveTextContent('Ayesha Rahman');
    expect(JSON.parse(localStorage.getItem('officeflow:shifts'))[0]).toMatchObject({ userId: 'employee-1', date, startTime: '09:00', endTime: '17:00' });
  });
  it('rejects overlaps but permits adjacent shifts', () => {
    open(); assign('09:00', '12:00'); assign('11:00', '13:00');
    expect(screen.getByRole('alert')).toHaveTextContent('overlaps');
    expect(JSON.parse(localStorage.getItem('officeflow:shifts'))).toHaveLength(1);
    assign('12:00', '13:00');
    expect(JSON.parse(localStorage.getItem('officeflow:shifts'))).toHaveLength(2);
  });
  it('requires a valid date and increasing times', () => {
    open(); assign('17:00', '09:00');
    expect(screen.getByRole('alert')).toHaveTextContent('End time must be after start time');
    expect(JSON.parse(localStorage.getItem('officeflow:shifts'))).toEqual([]);
  });
  it('excludes inactive users from assignment', () => {
    localStorage.setItem('officeflow:users', JSON.stringify([{ id: 'off', name: 'Inactive Person', status: 'Inactive', role: 'employee' }]));
    open();
    expect(within(screen.getByLabelText('Employee')).queryByRole('option', { name: 'Inactive Person' })).not.toBeInTheDocument();
  });
  it('employees request swaps and managers exchange ownership exactly once', () => {
    seed(); const view = open('employee', 'employee-1');
    fireEvent.change(screen.getByLabelText('Your shift'), { target: { value: 's1' } });
    fireEvent.change(screen.getByLabelText('Swap with shift'), { target: { value: 's2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Request swap' }));
    expect(JSON.parse(localStorage.getItem('officeflow:shiftSwaps'))[0]).toMatchObject({ fromShiftId: 's1', toShiftId: 's2', status: 'Pending', requestedById: 'employee-1' });
    expect(screen.queryByRole('button', { name: 'Approve swap' })).not.toBeInTheDocument();
    view.unmount(); open();
    fireEvent.click(screen.getByRole('button', { name: 'Approve swap' }));
    const shifts = JSON.parse(localStorage.getItem('officeflow:shifts'));
    expect(shifts[0].userId).toBe('employee-2'); expect(shifts[1].userId).toBe('employee-1');
    expect(JSON.parse(localStorage.getItem('officeflow:shiftSwaps'))[0].status).toBe('Approved');
    expect(screen.queryByRole('button', { name: 'Approve swap' })).not.toBeInTheDocument();
  });
  it.each(['conflict', 'stale', 'inactive'])('refuses unsafe swap approval: %s', (scenario) => {
    seed();
    const shifts = JSON.parse(localStorage.getItem('officeflow:shifts'));
    if (scenario === 'conflict') shifts.push({ id: 'busy', userId: 'employee-1', date, startTime: '14:00', endTime: '18:00' });
    if (scenario === 'stale') shifts[0].userId = 'employee-3';
    if (scenario === 'inactive') localStorage.setItem('officeflow:users', JSON.stringify([{ id: 'employee-1', name: 'Ayesha', status: 'Inactive' }, { id: 'employee-2', name: 'Rafi', status: 'Active' }]));
    localStorage.setItem('officeflow:shifts', JSON.stringify(shifts));
    localStorage.setItem('officeflow:shiftSwaps', JSON.stringify([{ id: 'swap1', fromShiftId: 's1', toShiftId: 's2', fromUserId: 'employee-1', toUserId: 'employee-2', requestedById: 'employee-1', status: 'Pending' }]));
    open(); fireEvent.click(screen.getByRole('button', { name: 'Approve swap' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/conflict|changed|inactive/i);
    expect(JSON.parse(localStorage.getItem('officeflow:shifts'))).toEqual(shifts);
    expect(JSON.parse(localStorage.getItem('officeflow:shiftSwaps'))[0].status).toBe('Pending');
    fireEvent.click(screen.getByRole('button', { name: 'Reject swap' }));
    expect(JSON.parse(localStorage.getItem('officeflow:shiftSwaps'))[0].status).toBe('Rejected');
  });
  it('employees see the complete roster but cannot assign shifts', () => {
    seed(); open('employee', 'employee-1');
    expect(screen.getByRole('table', { name: 'Shift roster' })).toHaveTextContent('Rafi Ahmed');
    expect(screen.queryByRole('button', { name: 'Assign shift' })).not.toBeInTheDocument();
  });
});
