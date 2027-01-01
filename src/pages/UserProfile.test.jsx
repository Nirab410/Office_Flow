/**
 * UserProfile.test.jsx — Tests for profile editing and the password simulation.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import UserProfile from './UserProfile.jsx';

/**
 * Sign in as the given role and render the profile page.
 */
function mount(role = 'admin') {
  sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: `${role}-1`, name: role === 'employee' ? 'Ayesha Rahman' : 'Demo user', email: `${role}@officeflow.test`, role }));
  return render(<AuthProvider><UserProfile /></AuthProvider>);
}

describe('UserProfile', () => {
  it('saves personal and emergency contact details to the shared user registry', () => {
    mount('employee');
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Ayesha Updated' } });
    fireEvent.change(screen.getByLabelText('Department'), { target: { value: 'Operations' } });
    fireEvent.change(screen.getByLabelText('Emergency contact name'), { target: { value: 'Family Contact' } });
    fireEvent.change(screen.getByLabelText('Emergency contact phone'), { target: { value: '+8801700000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(JSON.parse(sessionStorage.getItem('officeflow:demo-session'))).toMatchObject({ name: 'Ayesha Updated', emergencyContact: { name: 'Family Contact', phone: '+8801700000000' } });
    expect(JSON.parse(localStorage.getItem('officeflow:users')).find(user => user.id === 'employee-1')).toMatchObject({ name: 'Ayesha Updated', department: 'Operations', emergencyContactName: 'Family Contact', emergencyContactPhone: '+8801700000000' });
  });
  it('validates password confirmation and clears secrets without storing them', () => {
    mount('employee');
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'unique-secret-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simulate password change' }));
    expect(screen.getByText('Passwords do not match.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'unique-secret-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simulate password change' }));
    expect(screen.getByText(/Password change simulated/)).toBeInTheDocument();
    expect(screen.getByLabelText('New password')).toHaveValue('');
    expect(screen.getByLabelText('Confirm new password')).toHaveValue('');
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('unique-secret-123');
  });
  it('requires both emergency contact fields when one is supplied', () => {
    mount('employee');
    fireEvent.change(screen.getByLabelText('Emergency contact name'), { target: { value: 'Family' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(screen.getByText('Provide both the emergency contact name and phone.')).toBeInTheDocument();
  });
  it('validates name and email without permitting role edits', () => {
    mount('employee');
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(screen.getByText('Enter your name and a valid email address.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Role' })).not.toBeInTheDocument();
  });

});
