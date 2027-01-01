/**
 * TopNavbar.test.jsx — Tests for the notification centre scoping, persistence and live updates.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import { useDemoState } from '../services/useDemoState.js';
import TopNavbar from './TopNavbar.jsx';

/**
 * Helper button that writes a completed task through useDemoState.
 */
function UpdateTask() {
  const [, setTasks] = useDemoState('tasks', []);
  return <button onClick={() => setTasks([{ id: 'live', title: 'Review invoice', assigneeId: 'employee-1', status: 'Completed' }])}>Finish task</button>;
}
describe('Notification center', () => {
  it('does not expose another employee expense through HR notifications', () => {
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'hr-1', name: 'HR User', role: 'hr' }));
    localStorage.setItem('officeflow:expenses', JSON.stringify([{ id: 'private', description: 'Private reimbursement', submittedById: 'employee-1', status: 'Pending' }]));
    render(<AuthProvider><MemoryRouter><TopNavbar /></MemoryRouter></AuthProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Notifications/ }));
    expect(screen.queryByText('Private reimbursement')).not.toBeInTheDocument();
  });
  it('shows scoped notifications, persists mark-all-read and receives live updates', async () => {
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'employee-1', name: 'Ayesha', role: 'employee' }));
    localStorage.setItem('officeflow:tasks', '[]');
    const tree = () => <AuthProvider><MemoryRouter><TopNavbar /><UpdateTask /></MemoryRouter></AuthProvider>;
    const page = render(tree());
    fireEvent.click(screen.getByRole('button', { name: /Notifications/ }));
    expect(await screen.findByText('Recent notifications')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(screen.getByRole('button', { name: 'Notifications, 0 unread' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Finish task'));
    const notifications = screen.getByRole('button', { name: 'Notifications, 1 unread' });
    expect(notifications).toBeInTheDocument();
    expect(await screen.findByText('Review invoice')).toBeInTheDocument();
    page.unmount();
    render(tree());
    expect(screen.getByRole('button', { name: 'Notifications, 1 unread' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Notifications/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(screen.getByRole('button', { name: 'Notifications, 0 unread' })).toBeInTheDocument();
  });
});
