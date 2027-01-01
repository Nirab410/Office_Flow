import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext.jsx';
import { authApi } from '../services/authApi.js';

vi.mock('../services/authApi.js', () => ({ authApi: { loadSession: vi.fn(), login: vi.fn(), logout: vi.fn() } }));
const user = { id: 'server-user', name: 'Ayesha', email: 'ayesha@example.test', role: 'employee', active: true };
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function Harness() {
  const auth = useAuth();
  return <>
    <span>{auth.isLoading ? 'Checking' : auth.currentUser ? `${auth.currentUser.name}/${auth.currentUser.role}` : 'Signed out'}</span>
    <span>{auth.authError}</span>
    <span>{auth.switchRole ? 'Role switching enabled' : 'Server role only'}</span>
    <button onClick={() => auth.login({ email: user.email, password: ' Ab1! ', role: 'admin' }).catch(() => {})}>Login</button>
    <button onClick={() => auth.logout().catch(() => {})}>Logout</button>
    <button onClick={() => auth.recheckSession(true)}>Check again</button>
  </>;
}
beforeEach(() => {
  vi.resetAllMocks();
  authApi.loadSession.mockResolvedValue(null);
  authApi.login.mockResolvedValue(user);
  authApi.logout.mockResolvedValue({ message: 'Signed out.' });
});

describe('server-backed authentication', () => {
  it('ignores forged browser identities and waits for the server before deciding access', async () => {
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ ...user, role: 'admin' }));
    const pending = deferred();
    authApi.loadSession.mockReturnValue(pending.promise);
    render(<AuthProvider><Harness /></AuthProvider>);
    expect(screen.getByText('Checking')).toBeInTheDocument();
    expect(screen.queryByText('Ayesha/admin')).not.toBeInTheDocument();
    await act(async () => pending.resolve(null));
    expect(screen.getByText('Signed out')).toBeInTheDocument();
    expect(sessionStorage.getItem('officeflow:demo-session')).toBeNull();
  });

  it('restores the server identity without storing credentials or accepting local roster promotions', async () => {
    authApi.loadSession.mockResolvedValue(user);
    render(<AuthProvider><Harness /></AuthProvider>);
    expect(await screen.findByText('Ayesha/employee')).toBeInTheDocument();
    localStorage.setItem('officeflow:users', JSON.stringify([{ ...user, role: 'admin', active: true }]));
    act(() => window.dispatchEvent(new CustomEvent('officeflow:state-change', { detail: {
      key: 'officeflow:users', value: [{ ...user, role: 'admin' }],
    } })));
    expect(screen.getByText('Ayesha/employee')).toBeInTheDocument();
    expect(screen.getByText('Server role only')).toBeInTheDocument();
    expect(sessionStorage.length).toBe(0);
  });

  it('passes only credentials to login and uses the server role', async () => {
    render(<AuthProvider><Harness /></AuthProvider>);
    await screen.findByText('Signed out');
    fireEvent.click(screen.getByText('Login'));
    expect(await screen.findByText('Ayesha/employee')).toBeInTheDocument();
    expect(authApi.login).toHaveBeenCalledWith({ email: user.email, password: ' Ab1! ' });
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain(' Ab1! ');
  });

  it('does not establish a browser identity when login fails', async () => {
    authApi.login.mockRejectedValue(new Error('denied'));
    render(<AuthProvider><Harness /></AuthProvider>);
    await screen.findByText('Signed out');
    fireEvent.click(screen.getByText('Login'));
    await waitFor(() => expect(authApi.login).toHaveBeenCalled());
    expect(screen.getByText('Signed out')).toBeInTheDocument();
  });

  it('preserves the session on failed logout and clears it after a successful retry', async () => {
    authApi.loadSession.mockResolvedValue(user);
    authApi.logout.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ message: 'Signed out.' });
    render(<AuthProvider><Harness /></AuthProvider>);
    await screen.findByText('Ayesha/employee');
    fireEvent.click(screen.getByText('Logout'));
    await waitFor(() => expect(authApi.logout).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Ayesha/employee')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Logout'));
    expect(await screen.findByText('Signed out')).toBeInTheDocument();
  });

  it('a late session check cannot restore a user after successful logout', async () => {
    authApi.loadSession.mockResolvedValueOnce(user);
    const pending = deferred();
    authApi.loadSession.mockReturnValueOnce(pending.promise);
    render(<AuthProvider><Harness /></AuthProvider>);
    await screen.findByText('Ayesha/employee');
    fireEvent.click(screen.getByText('Check again'));
    expect(screen.getByText('Checking')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Logout'));
    await screen.findByText('Signed out');
    await act(async () => pending.resolve(user));
    expect(screen.getByText('Signed out')).toBeInTheDocument();
  });

  it('rechecks the server when a tab regains focus and removes a revoked identity', async () => {
    authApi.loadSession.mockResolvedValueOnce(user).mockResolvedValueOnce(null);
    render(<AuthProvider><Harness /></AuthProvider>);
    await screen.findByText('Ayesha/employee');
    act(() => window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText('Signed out')).toBeInTheDocument();
  });

  it('offers session-check recovery after an API outage without trusting browser storage', async () => {
    authApi.loadSession.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(user);
    render(<AuthProvider><Harness /></AuthProvider>);
    expect(await screen.findByText(/could not check your session/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Check again'));
    expect(await screen.findByText('Ayesha/employee')).toBeInTheDocument();
    expect(screen.queryByText(/could not check your session/)).not.toBeInTheDocument();
  });
});
