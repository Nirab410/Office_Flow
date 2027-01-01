/**
 * EmployeeDirectory.test.jsx — Tests for employee filtering and onboarding checklists.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageTestAuthProvider as AuthProvider } from '../test/PageTestAuthProvider.jsx';
import EmployeeDirectory from './EmployeeDirectory.jsx';

/**
 * Sign in as the given role and render the directory.
 */
function mount(role = 'admin') {
  sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: `${role}-1`, name: role === 'employee' ? 'Ayesha Rahman' : 'Demo user', email: `${role}@officeflow.test`, role }));
  return render(<AuthProvider><EmployeeDirectory /></AuthProvider>);
}

describe('EmployeeDirectory', () => {
  it('filters employees and persists onboarding completion on the user record', () => {
    mount('hr');
    fireEvent.change(screen.getByLabelText('Search employees'), { target: { value: 'Rafi' } });
    expect(screen.queryByText('Ayesha Rahman')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Onboarding for Rafi Ahmed' }));
    fireEvent.click(screen.getByLabelText('Paperwork completed'));
    expect(JSON.parse(localStorage.getItem('officeflow:users')).find(user => user.id === 'employee-2').onboarding.paperwork).toBe(true);
  });
  it('combines department and name filters and displays an empty state', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Filter by department'), { target: { value: 'Finance' } });
    expect(screen.getByText('Rafi Ahmed')).toBeInTheDocument();
    expect(screen.queryByText('Maliha Chowdhury')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search employees'), { target: { value: 'missing' } });
    expect(screen.getByText('No employees match your filters.')).toBeInTheDocument();
  });
  it('denies manager access to HR checklists', () => {
    mount('manager');
    expect(screen.getByText('HR or administrator access required.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Onboarding for/ })).not.toBeInTheDocument();
  });

});
