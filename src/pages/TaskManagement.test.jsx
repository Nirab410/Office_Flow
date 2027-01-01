/**
 * TaskManagement.test.jsx — Tests for task CRUD, filtering and status permissions.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { useEffect } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import TaskManagement from './TaskManagement.jsx';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import { useAuth } from '../context/AuthContext.jsx';

/**
 * Sign in a given role and expose a role-switch button.
 */
function AuthenticatedPage({ role = 'manager', children }) {
  const { login, switchRole } = useAuth();

  useEffect(() => {
    login({ id: role === 'manager' ? 'manager-1' : 'employee-1', name: role === 'manager' ? 'Tanvir Hasan' : 'Ayesha Rahman', email: `${role}@example.com`, role });
  }, [login, role]);

  return <><button onClick={() => switchRole('employee')}>View as employee</button>{children}</>;
}

describe('TaskManagement', () => {
  it('keeps task status when navigating away and returning', async () => {
    const page = render(<AuthProvider><AuthenticatedPage role="employee"><TaskManagement /></AuthenticatedPage></AuthProvider>);
    const status = await screen.findByRole('combobox', { name: 'Status for Prepare monthly report' });
    fireEvent.change(status, { target: { value: 'Completed' } });
    page.unmount();
    render(<AuthProvider><AuthenticatedPage role="employee"><TaskManagement /></AuthenticatedPage></AuthProvider>);
    expect(await screen.findByRole('combobox', { name: 'Status for Prepare monthly report' })).toHaveValue('Completed');
  });
  it('shows inline validation when a manager submits an empty task form', async () => {
    render(<AuthProvider><AuthenticatedPage><TaskManagement /></AuthenticatedPage></AuthProvider>);

    await waitFor(() => expect(screen.getByRole('button', { name: /Create task/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Create task/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /Create task/i }).at(-1));

    expect(screen.getByText('Task title is required.')).toBeInTheDocument();
    expect(screen.getByText('Description is required.')).toBeInTheDocument();
    expect(screen.getByText('Select an employee to assign this task.')).toBeInTheDocument();
  });

  it.each(['manager', 'admin'])('lets %s edit and delete a task and persists the changes', async (role) => {
    const page = render(<AuthProvider><AuthenticatedPage role={role}><TaskManagement /></AuthenticatedPage></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Prepare monthly report' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('Task title')).toHaveValue('Prepare monthly report');
    fireEvent.change(dialog.getByLabelText('Task title'), { target: { value: 'Updated report' } });
    fireEvent.change(dialog.getByLabelText('Assign to'), { target: { value: 'hr-1' } });
    fireEvent.change(dialog.getByLabelText('Due date'), { target: { value: '2099-12-20' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    const row = (await screen.findByText('Updated report')).closest('tr');
    expect(within(row).getByText('Nusrat Jahan')).toBeInTheDocument();
    expect(within(row).getByRole('combobox', { name: 'Status for Updated report' })).toHaveValue('In Progress');
    page.unmount();
    render(<AuthProvider><AuthenticatedPage role={role}><TaskManagement /></AuthenticatedPage></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Updated report' }));
    const confirmation = within(screen.getByRole('dialog'));
    fireEvent.click(confirmation.getByRole('button', { name: 'Delete task' }));
    await waitFor(() => expect(screen.queryByText('Updated report')).not.toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem('officeflow:tasks')).some(({ title }) => title === 'Updated report')).toBe(false);
  });

  it('keeps HR task access read-only', async () => {
    render(<AuthProvider><AuthenticatedPage role="hr"><TaskManagement /></AuthenticatedPage></AuthProvider>);
    const row = (await screen.findByText('Prepare monthly report')).closest('tr');
    expect(within(row).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(row).getByText('In Progress')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Edit |Delete / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create task/i })).not.toBeInTheDocument();
  });

  it('uses a single 12-column filter row and accessible warning badges without hidden duplicate statuses', async () => {
    const { container } = render(<AuthProvider><AuthenticatedPage><TaskManagement /></AuthenticatedPage></AuthProvider>);
    await screen.findByText('Prepare monthly report');
    const columns = [...container.querySelector('.row').children];
    for (const breakpoint of ['md', 'lg']) {
      const sizes = columns.map((column) => Number((column.className.match(new RegExp(`col-${breakpoint}-(\\d+)`)) ?? column.className.match(/col-md-(\d+)/))[1]));
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(12);
    }
    expect(container.querySelector('.status-select')).not.toBeInTheDocument();
    expect(container.querySelector('.badge.d-none')).not.toBeInTheDocument();
    screen.getAllByText('Medium', { selector: '.badge' }).forEach((badge) => expect(badge).toHaveClass('text-dark'));
  });

  it('hides an open management form after role downgrade and blocks stale submissions', async () => {
    render(<AuthProvider><AuthenticatedPage><TaskManagement /></AuthenticatedPage></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Prepare monthly report' }));
    const form = screen.getByRole('dialog').querySelector('form');
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Unauthorized edit' } });
    fireEvent.click(screen.getByRole('button', { name: 'View as employee' }));
    fireEvent.submit(form);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem('officeflow:tasks')).some(({ title }) => title === 'Unauthorized edit')).toBe(false);
  });

  it('allows editing an overdue task without changing its original due date', async () => {
    const tasks = [{ id: 'old-task', title: 'Overdue task', description: 'Existing work', assigneeId: 'employee-1', assigneeName: 'Ayesha Rahman', priority: 'Medium', status: 'To Do', dueDate: '2000-01-01' }];
    localStorage.setItem('officeflow:tasks', JSON.stringify(tasks));
    render(<AuthProvider><AuthenticatedPage><TaskManagement /></AuthenticatedPage></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Overdue task' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Task title'), { target: { value: 'Overdue report' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Overdue report')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('officeflow:tasks'))[0].dueDate).toBe('2000-01-01');
  });

  it('creates tasks for active team members of every role from the saved user roster', async () => {
    const people = ['employee', 'manager', 'hr', 'admin'].map((role) => ({ id: `new-${role}`, name: `New ${role}`, role, active: true }));
    localStorage.setItem('officeflow:users', JSON.stringify([...people, { id: 'inactive', name: 'Inactive User', role: 'employee', active: false }]));
    render(<AuthProvider><AuthenticatedPage><TaskManagement /></AuthenticatedPage></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Create task' }));
    const dialog = within(screen.getByRole('dialog'));
    const assignee = dialog.getByLabelText('Assign to');
    expect(within(assignee).getByRole('option', { name: 'Select team member' })).toBeInTheDocument();
    for (const person of people) expect(within(assignee).getByRole('option', { name: person.name })).toBeInTheDocument();
    expect(within(assignee).queryByRole('option', { name: 'Inactive User' })).not.toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Task title'), { target: { value: 'New roster assignment' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: 'Handle onboarding' } });
    fireEvent.change(assignee, { target: { value: 'new-hr' } });
    fireEvent.change(dialog.getByLabelText('Due date'), { target: { value: '2099-12-20' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Create task' }));
    expect(within((await screen.findByText('New roster assignment')).closest('tr')).getByText('New hr')).toBeInTheDocument();
  });

  it('rejects an inactive assignee in the save handler even if injected into the select', async () => {
    localStorage.setItem('officeflow:users', JSON.stringify([{ id: 'inactive', name: 'Inactive User', role: 'hr', active: false }]));
    render(<AuthProvider><AuthenticatedPage><TaskManagement /></AuthenticatedPage></AuthProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Create task' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Task title'), { target: { value: 'Invalid assignment' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: 'Must not save' } });
    fireEvent.change(dialog.getByLabelText('Due date'), { target: { value: '2099-12-20' } });
    const select = dialog.getByLabelText('Assign to');
    select.add(new Option('Inactive User', 'inactive'));
    fireEvent.change(select, { target: { value: 'inactive' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Create task' }));
    expect(dialog.getByText('Select an active team member.')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('officeflow:tasks')).some(({ title }) => title === 'Invalid assignment')).toBe(false);
  });

  it('lets an employee update the status of an assigned task', async () => {
    render(<AuthProvider><AuthenticatedPage role="employee"><TaskManagement /></AuthenticatedPage></AuthProvider>);

    await waitFor(() => expect(screen.getByDisplayValue('In Progress')).toBeInTheDocument());
    fireEvent.change(screen.getByDisplayValue('In Progress'), { target: { value: 'Completed' } });

    expect(screen.getByDisplayValue('Completed')).toBeInTheDocument();
  });
});
