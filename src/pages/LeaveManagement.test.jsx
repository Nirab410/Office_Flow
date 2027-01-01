/**
 * LeaveManagement.test.jsx — Tests for balances, overlap/quota validation and approvals.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { useEffect } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import LeaveManagement from './LeaveManagement.jsx';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useDemoState } from '../services/useDemoState.js';

/**
 * External controls that mutate shared state and the session.
 */
function LiveControls() {
  const { login } = useAuth();
  const [, setSettings] = useDemoState('settings', { annualLeave: 18, sickLeave: 10, casualLeave: 12 });
  const [, setLeaves] = useDemoState('leaves', []);
  return <><button onClick={() => setSettings((previous) => ({ ...previous, annualLeave: 9 }))}>Change quota</button><button onClick={() => setLeaves((previous) => previous.map((leave) => ({ ...leave, status: 'Approved' })))}>External approval</button><button onClick={() => login({ id: 'employee-1', name: 'Ayesha Rahman', role: 'manager' })}>Same user as manager</button></>;
}

/**
 * Sign in a fixed user with the given role, then render children.
 */
function AuthenticatedPage({ role = 'employee', children }) {
  const { login } = useAuth();

  useEffect(() => {
    login({ id: role === 'employee' ? 'employee-1' : 'manager-1', name: role === 'employee' ? 'Ayesha Rahman' : 'Tanvir Hasan', email: `${role}@example.com`, role });
  }, [login, role]);

  return children;
}

describe('LeaveManagement', () => {
  it('updates usage and settings quotas live without role-based balance resets', async () => {
    const year = new Date().getFullYear();
    localStorage.setItem('officeflow:leaves', JSON.stringify([{ id: 'live', employeeId: 'employee-1', employeeName: 'Ayesha Rahman', type: 'Annual Leave', startDate: `${year}-01-01`, endDate: `${year}-01-03`, days: 3, status: 'Pending' }]));
    render(<AuthProvider><AuthenticatedPage><LiveControls /><LeaveManagement /></AuthenticatedPage></AuthProvider>);
    await screen.findByRole('button', { name: /Apply for leave/i });
    const annual = () => within(screen.getAllByText('Annual Leave')[0].closest('.card'));
    expect(annual().getByText('0 used')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'External approval' }));
    expect(annual().getByText('3 used')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change quota' }));
    expect(annual().getByText('9 total')).toBeInTheDocument();
    expect(annual().getByText('6')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Same user as manager' }));
    expect(annual().getByText('3 used')).toBeInTheDocument();
    expect(annual().getByText('9 total')).toBeInTheDocument();
  });
  it('derives current-year balances from only this user’s approved dates and includes unpaid usage', async () => {
    const year = new Date().getFullYear();
    const record = { employeeId: 'employee-1', employeeName: 'Ayesha Rahman', type: 'Annual Leave', status: 'Approved' };
    localStorage.setItem('officeflow:leaves', JSON.stringify([
      { ...record, id: 'own', startDate: `${year}-01-01`, endDate: `${year}-01-03`, days: 99 },
      { ...record, id: 'other', employeeId: 'employee-2', startDate: `${year}-02-01`, endDate: `${year}-02-05` },
      { ...record, id: 'pending', status: 'Pending', startDate: `${year}-03-01`, endDate: `${year}-03-05` },
      { ...record, id: 'old', startDate: `${year - 1}-01-01`, endDate: `${year - 1}-01-05` },
      { ...record, id: 'unpaid', type: 'Unpaid Leave', startDate: `${year}-04-01`, endDate: `${year}-04-02` },
    ]));
    render(<AuthProvider><AuthenticatedPage><LeaveManagement /></AuthenticatedPage></AuthProvider>);
    await screen.findByRole('button', { name: /Apply for leave/i });
    const annual = screen.getAllByText('Annual Leave')[0].closest('.card');
    expect(within(annual).getByText('3 used')).toBeInTheDocument();
    expect(within(annual).getByText('18 total')).toBeInTheDocument();
    const unpaid = screen.getAllByText('Unpaid Leave')[0].closest('.card');
    expect(within(unpaid).getByText('2 used')).toBeInTheDocument();
    expect(within(unpaid).getByText('Unlimited')).toBeInTheDocument();
  });
  it.each(['Pending', 'Approved'])('blocks applications overlapping %s requests', async (status) => {
    localStorage.setItem('officeflow:leaves', JSON.stringify([{ id: 'existing', employeeId: 'employee-1', employeeName: 'Ayesha', type: 'Sick Leave', startDate: '2099-02-02', endDate: '2099-02-04', status }]));
    render(<AuthProvider><AuthenticatedPage><LeaveManagement /></AuthenticatedPage></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Apply for leave/i }));
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2099-02-04' } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2099-02-05' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Trip' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit application' }));
    expect(screen.getByText(/overlaps an existing pending or approved leave/i)).toBeInTheDocument();
  });

  it('blocks leave exceeding the annual quota in either calendar year', async () => {
    localStorage.setItem('officeflow:leaves', JSON.stringify([{ id: 'existing', employeeId: 'employee-1', type: 'Annual Leave', startDate: '2100-02-01', endDate: '2100-02-18', status: 'Approved' }]));
    render(<AuthProvider><AuthenticatedPage><LeaveManagement /></AuthenticatedPage></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Apply for leave/i }));
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2099-12-31' } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2100-01-01' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Trip' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit application' }));
    expect(screen.getByText(/exceeds.*2100/i)).toBeInTheDocument();
  });

  it('validates missing dates and reason in the leave modal', async () => {
    render(<AuthProvider><AuthenticatedPage><LeaveManagement /></AuthenticatedPage></AuthProvider>);

    await waitFor(() => expect(screen.getByRole('button', { name: /Apply for leave/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Apply for leave/i }));
    fireEvent.click(screen.getByRole('button', { name: /Submit application/i }));

    expect(screen.getByText('Start date is required.')).toBeInTheDocument();
    expect(screen.getByText('End date is required.')).toBeInTheDocument();
    expect(screen.getByText('Reason is required.')).toBeInTheDocument();
  });

  it('does not let a manager review their own pending leave', async () => {
    localStorage.setItem('officeflow:leaves', JSON.stringify([{ id: 'self', employeeId: 'manager-1', employeeName: 'Tanvir Hasan', type: 'Annual Leave', startDate: '2099-01-01', endDate: '2099-01-02', days: 2, status: 'Pending' }]));
    render(<AuthProvider><AuthenticatedPage role="manager"><LeaveManagement /></AuthenticatedPage></AuthProvider>);
    await screen.findByText('Tanvir Hasan');
    expect(screen.queryByRole('button', { name: 'Approve Tanvir Hasan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject Tanvir Hasan' })).not.toBeInTheDocument();
    expect(screen.getByText('Awaiting another reviewer')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toHaveClass('text-dark');
  });

  it('revalidates the employee quota when a manager approves', async () => {
    localStorage.setItem('officeflow:leaves', JSON.stringify([
      { id: 'used', employeeId: 'employee-1', employeeName: 'Ayesha', type: 'Annual Leave', startDate: '2099-01-01', endDate: '2099-01-18', days: 18, status: 'Approved' },
      { id: 'new', employeeId: 'employee-1', employeeName: 'Ayesha', type: 'Annual Leave', startDate: '2099-02-01', endDate: '2099-02-02', days: 2, status: 'Pending' },
    ]));
    render(<AuthProvider><AuthenticatedPage role="manager"><LeaveManagement /></AuthenticatedPage></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve Ayesha' }));
    expect(screen.getByText('Pending')).toBeInTheDocument();
  });

  it('lets a manager approve a pending leave request', async () => {
    render(<AuthProvider><AuthenticatedPage role="manager"><LeaveManagement /></AuthenticatedPage></AuthProvider>);

    await waitFor(() => expect(screen.getByRole('button', { name: /Approve Ayesha Rahman/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Approve Ayesha Rahman/i }));

    expect(screen.getAllByText('Approved').length).toBeGreaterThan(1);
  });
});
