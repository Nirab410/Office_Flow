/**
 * ServiceRequests.test.jsx — Tests for request submission, filtering and management.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { useEffect } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import ServiceRequests from './ServiceRequests.jsx';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import { useAuth } from '../context/AuthContext.jsx';

/**
 * Sign in a role and render the page with role-switch buttons.
 */
function Session({ role = 'employee' }) {
  const { login, switchRole } = useAuth();
  useEffect(() => {
    login({ id: `${role}-1`, name: role === 'employee' ? 'Ayesha Rahman' : 'Review Manager', email: `${role}@example.com`, role });
  }, [login, role]);
  return <><button onClick={() => switchRole('manager')}>View as manager</button><button onClick={() => switchRole('admin')}>View as admin</button><button onClick={() => switchRole('employee')}>View as employee</button><ServiceRequests /></>;
}

/**
 * Render the page as the given role and wait for the submit button.
 */
async function openPage(role = 'employee') {
  const page = render(<AuthProvider><Session role={role} /></AuthProvider>);
  await screen.findByRole('button', { name: 'New request' });
  return page;
}

describe('ServiceRequests rendered workflows', () => {
  beforeEach(() => localStorage.clear());

  it.each(['manager', 'hr', 'admin'])('lets %s persist owner, priority and resolution notes', async (role) => {
    const page = await openPage(role);
    fireEvent.click(screen.getByRole('button', { name: 'Manage Air conditioning issue' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Owner / technician'), { target: { value: 'hr-1' } });
    fireEvent.change(dialog.getByLabelText('Priority'), { target: { value: 'Medium' } });
    fireEvent.change(dialog.getByLabelText('Resolution notes'), { target: { value: '  Replaced cooling unit.  ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    const row = screen.getByText('Air conditioning issue').closest('tr');
    await waitFor(() => expect(within(row).getByText('Nusrat Jahan')).toBeInTheDocument());
    expect(within(row).getByText('Medium')).toHaveClass('text-dark');
    expect(within(row).getByText('Replaced cooling unit.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    page.unmount();
    await openPage('employee');
    expect(screen.queryByRole('button', { name: /Manage Air/ })).not.toBeInTheDocument();
    expect(within(screen.getByText('Air conditioning issue').closest('tr')).getByText('Nusrat Jahan')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('officeflow:service-requests')).find(({ id }) => id === 'request-1')).toMatchObject({ ownerId: 'hr-1', ownerName: 'Nusrat Jahan', priority: 'Medium', resolutionNotes: 'Replaced cooling unit.' });
  });

  it('hides management fields and blocks an open form after switching to employee', async () => {
    await openPage('manager');
    fireEvent.click(screen.getByRole('button', { name: 'Manage Air conditioning issue' }));
    const form = screen.getByRole('dialog').querySelector('form');
    fireEvent.change(screen.getByLabelText('Resolution notes'), { target: { value: 'Unauthorized notes' } });
    fireEvent.click(screen.getByRole('button', { name: 'View as employee' }));
    fireEvent.submit(form);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem('officeflow:service-requests')).find(({ id }) => id === 'request-1').resolutionNotes).toBeUndefined();
  });

  it('rejects whitespace-only creation fields without adding a request', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'New request' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Subject'), { target: { value: '   ' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: '   ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit request' }));
    expect(dialog.getByText('Subject is required.')).toBeInTheDocument();
    expect(dialog.getByText('Description is required.')).toBeInTheDocument();
    expect(screen.getByText('1 request shown')).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Subject'), { target: { value: 'Monitor issue' } });
    expect(dialog.queryByText('Subject is required.')).not.toBeInTheDocument();
    expect(dialog.getByText('Description is required.')).toBeInTheDocument();
  });

  it.each(['manager', 'admin'])('restricts employee visibility while allowing %s status changes', async (role) => {
    await openPage();
    expect(screen.getByText('Air conditioning issue')).toBeInTheDocument();
    expect(screen.queryByText('Access card replacement')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /Status for/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `View as ${role}` }));
    expect(screen.getByText('Access card replacement')).toBeInTheDocument();
    expect(screen.getByText('Install design software')).toBeInTheDocument();
    const status = screen.getByRole('combobox', { name: 'Status for Air conditioning issue' });
    fireEvent.change(status, { target: { value: 'In Progress' } });
    expect(status).toHaveValue('In Progress');
    fireEvent.change(status, { target: { value: 'Resolved' } });
    expect(status).toHaveValue('Resolved');
    fireEvent.click(screen.getByRole('button', { name: 'View as employee' }));
    const row = screen.getByText('Air conditioning issue').closest('tr');
    expect(within(row).getByText('Resolved')).toBeInTheDocument();
    expect(within(row).queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByText('Access card replacement')).not.toBeInTheDocument();
  });

  it('shows the submitted request even when the previous filters would hide it', async () => {
    await openPage();
    fireEvent.change(screen.getByPlaceholderText('Search subject or requester'), { target: { value: 'unrelated search' } });
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Resolved' } });
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'Finance' } });
    fireEvent.click(screen.getByRole('button', { name: 'New request' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Subject'), { target: { value: '  Broken monitor  ' } });
    fireEvent.change(dialog.getByLabelText('Category'), { target: { value: 'IT Support' } });
    fireEvent.change(dialog.getByLabelText('Priority'), { target: { value: 'High' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: '  Screen keeps flickering.  ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Submit request' }));
    expect(dialog.getByRole('button', { name: 'Submitting...' })).toBeDisabled();
    const row = (await screen.findByText('Broken monitor')).closest('tr');
    expect(within(row).getByText('IT Support · Screen keeps flickering.')).toBeInTheDocument();
    expect(within(row).getByText('Ayesha Rahman')).toBeInTheDocument();
    expect(within(row).getByText('High')).toBeInTheDocument();
    expect(within(row).getByText('Open')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'New request' }));
    expect(screen.getByLabelText('Subject')).toHaveValue('');
    expect(screen.getByLabelText('Description')).toHaveValue('');
  });
});
