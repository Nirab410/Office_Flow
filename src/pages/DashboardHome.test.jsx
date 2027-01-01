/**
 * DashboardHome.test.jsx — Tests for dashboard KPIs, greeting and live updates.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { useEffect } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDemoState } from '../services/useDemoState.js';
import DashboardHome from './DashboardHome.jsx';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import { useAuth } from '../context/AuthContext.jsx';

/**
 * Sign in an employee, then render the dashboard.
 */
function AuthenticatedDashboard() {
  const { login } = useAuth();

  useEffect(() => {
    login({ id: 'employee-1', name: 'Ayesha Rahman', email: 'ayesha@example.com', role: 'employee' });
  }, [login]);

  return <DashboardHome />;
}

describe('DashboardHome', () => {
  it('uses the same approved leave ledger and quota as leave management', async () => {
    const year = new Date().getFullYear();
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'employee-1', name: 'Ayesha', role: 'employee' }));
    localStorage.setItem('officeflow:settings', JSON.stringify({ annualLeave: 20 }));
    localStorage.setItem('officeflow:leaves', JSON.stringify([
      { id: 'cross-year', employeeId: 'employee-1', type: 'Annual Leave', status: 'Approved', startDate: `${year - 1}-12-31`, endDate: `${year}-01-02`, days: 3 },
      { id: 'pending', employeeId: 'employee-1', type: 'Annual Leave', status: 'Pending', startDate: `${year}-12-20`, endDate: `${year}-12-25`, days: 6 },
    ]));
    render(<AuthProvider><DashboardHome /></AuthProvider>);
    expect(await screen.findByText('18 days')).toBeInTheDocument();
  });
  it('greets the real user after switching role and calculates KPIs from live records', async () => {
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'employee-1', name: 'Actual User', role: 'manager' }));
    localStorage.setItem('officeflow:tasks', JSON.stringify([{ id: 'one', title: 'Live task', status: 'To Do', assigneeId: 'employee-1' }]));
    function Mutate() { const [tasks, set] = useDemoState('tasks', []); return <button onClick={() => set([...tasks, { id: 'two', title: 'New task', status: 'Completed', assigneeId: 'employee-1' }])}>Add live task</button>; }
    render(<AuthProvider><DashboardHome /><Mutate /></AuthProvider>);
    expect(await screen.findByRole('heading', { name: /Actual User/ })).toBeInTheDocument();
    const label = screen.getByText('Team Tasks');
    expect(within(label.parentElement).getByText('1')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Add live task'));
    expect(within(label.parentElement).getByText('2')).toBeInTheDocument();
    expect(screen.getByText(/New task/)).toBeInTheDocument();
  });
  it('renders role-specific KPI cards and recent activity', async () => {
    render(
      <AuthProvider>
        <AuthenticatedDashboard />
      </AuthProvider>,
    );

    await waitFor(() => expect(screen.getByText('Pending Tasks')).toBeInTheDocument());
    expect(screen.getByText('Recent Activity')).toBeInTheDocument();
    expect(screen.getAllByText('Ayesha Rahman').length).toBeGreaterThan(0);
  });
});
