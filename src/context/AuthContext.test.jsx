/**
 * AuthContext.test.jsx — Tests for the demo session provider: switching, reconciliation and logout.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDemoState } from '../services/useDemoState.js';
import { demoUsers } from '../services/mockData.js';
import { AuthProvider, useAuth } from './AuthContext.jsx';

/**
 * Minimal harness exposing the auth context controls.
 */
function AuthHarness() {
  const { currentUser, login, switchRole } = useAuth();

  return (
    <div>
      <span>{currentUser?.role ?? 'Signed out'}</span>
      <button onClick={() => login({ name: 'Demo User', email: 'demo@example.com' })}>
        Sign in
      </button>
      <label htmlFor="role">Demo role</label>
      <select id="role" value={currentUser?.role ?? ''} onChange={(event) => switchRole(event.target.value)}>
        <option value="">Choose a role</option>
        <option value="employee">Employee</option>
        <option value="manager">Manager</option>
        <option value="hr">HR Officer</option>
        <option value="admin">Administrator</option>
      </select>
    </div>
  );
}

describe('AuthContext', () => {
  it('reconciles managed role edits while retaining an explicit demo switch on unrelated edits', () => {
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'employee-1', name: 'Ayesha', role: 'employee' }));
    localStorage.setItem('officeflow:users', JSON.stringify(demoUsers));
    function EditRole() {
      const [users, setUsers] = useDemoState('users', demoUsers);
      const { currentUser, switchRole } = useAuth();
      return <><span>Active role: {currentUser?.role}</span><button onClick={() => switchRole('hr')}>Switch demo</button><button onClick={() => setUsers(users.map((user) => user.id === 'employee-1' ? { ...user, role: 'manager' } : user))}>Promote</button></>;
    }
    render(<AuthProvider><EditRole /></AuthProvider>);
    fireEvent.click(screen.getByText('Switch demo'));
    expect(screen.getByText('Active role: hr')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Promote'));
    expect(screen.getByText('Active role: manager')).toBeInTheDocument();
  });
  it('signs out an active session when its account is deactivated', () => {
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'employee-1', name: 'Ayesha', role: 'employee' }));
    function Deactivate() {
      const [users, setUsers] = useDemoState('users', demoUsers);
      const { currentUser } = useAuth();
      return <button onClick={() => setUsers(users.map((user) => ({ ...user, active: false })))}>{currentUser ? 'Deactivate' : 'Session ended'}</button>;
    }
    render(<AuthProvider><Deactivate /></AuthProvider>);
    fireEvent.click(screen.getByText('Deactivate'));
    expect(screen.getByText('Session ended')).toBeInTheDocument();
  });
  it('updates the current identity from a personal profile without changing its role', () => {
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'employee-1', name: 'Ayesha', role: 'employee' }));
    function Profile() {
      const { currentUser, updateProfile } = useAuth();
      return <button onClick={() => updateProfile({ name: 'Updated', department: 'IT', role: 'admin' })}>{currentUser.name} / {currentUser.role}</button>;
    }
    render(<AuthProvider><Profile /></AuthProvider>);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('Updated / employee')).toBeInTheDocument();
  });
  it('restores a demo session after remount and clears it on logout', () => {
    function Session() {
      const { currentUser, login, logout } = useAuth();
      return <><span>{currentUser?.name ?? 'No session'}</span><button onClick={() => login({ id: 'employee-1', name: 'Ayesha', role: 'employee' })}>Login demo</button><button onClick={logout}>Logout demo</button></>;
    }
    const page = render(<AuthProvider><Session /></AuthProvider>);
    fireEvent.click(screen.getByText('Login demo'));
    page.unmount();
    const restored = render(<AuthProvider><Session /></AuthProvider>);
    expect(screen.getByText('Ayesha')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Logout demo'));
    restored.unmount();
    render(<AuthProvider><Session /></AuthProvider>);
    expect(screen.getByText('No session')).toBeInTheDocument();
  });
  it('starts signed out so protected pages can redirect to login', () => {
    render(
      <AuthProvider>
        <AuthHarness />
      </AuthProvider>,
    );

    expect(screen.getByText('Signed out')).toBeInTheDocument();
  });

  it('does not change roles while signed out', () => {
    render(
      <AuthProvider>
        <AuthHarness />
      </AuthProvider>,
    );

    fireEvent.change(screen.getByRole('combobox', { name: 'Demo role' }), {
      target: { value: 'hr' },
    });

    expect(screen.getByText('Signed out')).toBeInTheDocument();
  });

  it('signs in a demo user and changes the active role without signing out', () => {
    render(
      <AuthProvider>
        <AuthHarness />
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('employee')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: 'Demo role' }), {
      target: { value: 'manager' },
    });

    expect(screen.getByText('manager')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });
});
