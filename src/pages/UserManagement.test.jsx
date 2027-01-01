/**
 * UserManagement.test.jsx — Tests for user creation, editing and activation.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import UserManagement from './UserManagement.jsx';

/**
 * Sign in as the given role and render user management.
 */
function mount(role = 'admin') {
  sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: `${role}-1`, name: 'Demo user', role }));
  return render(<AuthProvider><UserManagement /></AuthProvider>);
}

describe('UserManagement', () => {
  it('creates a user in the shared registry without persisting credentials', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Full name'), { target: { value: 'New Colleague' } });
    fireEvent.change(dialog.getByLabelText('Email address'), { target: { value: 'new@officeflow.test' } });
    fireEvent.change(dialog.getByLabelText('Department'), { target: { value: 'Engineering' } });
    fireEvent.change(dialog.getByLabelText('Role'), { target: { value: 'manager' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save user' }));
    expect(screen.getByText('New Colleague')).toBeInTheDocument();
    const created = JSON.parse(localStorage.getItem('officeflow:users')).find(user => user.email === 'new@officeflow.test');
    expect(created).toMatchObject({ role: 'manager', department: 'Engineering', active: true });
    expect(created).not.toHaveProperty('password');
  });
  it('edits roles and departments while preserving onboarding metadata', () => {
    localStorage.setItem('officeflow:users', JSON.stringify([{ id: 'employee-x', name: 'Test Person', email: 'person@test.example', role: 'employee', onboarding: { paperwork: true } }]));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Test Person' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Department'), { target: { value: 'Finance' } });
    fireEvent.change(dialog.getByLabelText('Role'), { target: { value: 'hr' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save user' }));
    expect(JSON.parse(localStorage.getItem('officeflow:users'))[0]).toMatchObject({ role: 'hr', department: 'Finance', onboarding: { paperwork: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Test Person' }));
    expect(screen.getByText('Inactive')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Activate Test Person' }));
    expect(screen.getByText('Active')).toBeInTheDocument();
  });
  it('rejects duplicate email addresses case-insensitively', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Full name'), { target: { value: 'Duplicate' } });
    fireEvent.change(dialog.getByLabelText('Department'), { target: { value: 'Operations' } });
    fireEvent.change(dialog.getByLabelText('Email address'), { target: { value: 'EMPLOYEE@officeflow.test' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save user' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('already exists');
  });
  it('denies non-admin access', () => {
    mount('hr');
    expect(screen.getByText('Administrator access required.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add user' })).not.toBeInTheDocument();
  });

});
