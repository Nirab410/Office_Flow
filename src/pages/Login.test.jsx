import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Login from './Login.jsx';
import { AuthProvider } from '../context/AuthContext.jsx';
import { authApi } from '../services/authApi.js';
import { ApiError } from '../services/apiClient.js';

vi.mock('../services/authApi.js', () => ({ authApi: { loadSession: vi.fn(), login: vi.fn(), logout: vi.fn() } }));
const user = { id: 'verified-user', name: 'Ayesha', email: 'ayesha@example.test', role: 'employee', active: true };
beforeEach(() => {
  vi.resetAllMocks();
  authApi.loadSession.mockResolvedValue(null);
  authApi.login.mockResolvedValue(user);
});
async function renderLogin(from) {
  render(<AuthProvider><MemoryRouter initialEntries={[{ pathname: '/login', state: from ? { from } : undefined }]}>
    <Routes><Route path="/login" element={<Login />} /><Route path="/dashboard" element={<div>Dashboard route</div>} />
      <Route path="/signup" element={<div>Signup route</div>} /><Route path="/tasks" element={<div>Tasks route</div>} /></Routes>
  </MemoryRouter></AuthProvider>);
  await screen.findByRole('button', { name: 'Sign in' });
}
function fill(password = ' Aa1! ') {
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: '  AYESHA@example.test  ' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
}

describe('API login', () => {
  it('links to signup and removes the prototype credentials from the login screen', async () => {
    await renderLogin();
    expect(screen.queryByText('Demo accounts')).not.toBeInTheDocument();
    expect(screen.queryByText('demo123')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Sign up' }));
    expect(screen.getByText('Signup route')).toBeInTheDocument();
  });

  it('validates empty fields before making any login request', async () => {
    await renderLogin();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Email is required.')).toBeInTheDocument();
    expect(screen.getByText('Password is required.')).toBeInTheDocument();
    expect(authApi.login).not.toHaveBeenCalled();
  });

  it('normalizes email, preserves the exact password and returns to the requested private page', async () => {
    await renderLogin({ pathname: '/tasks', search: '?status=done' });
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Tasks route')).toBeInTheDocument();
    expect(authApi.login).toHaveBeenCalledWith({ email: user.email, password: ' Aa1! ' });
  });

  it('accepts an existing longer password without applying the new-account policy', async () => {
    await renderLogin({ pathname: '//untrusted.example' });
    fill('existing-older-password-123');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Dashboard route')).toBeInTheDocument();
  });

  it('shows an authentication error and allows correcting the form', async () => {
    authApi.login.mockRejectedValueOnce(new ApiError('Confirm your email and check your credentials.', { status: 401 }));
    await renderLogin();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirm your email');
    expect(screen.getByLabelText('Password')).toHaveValue(' Aa1! ');
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Another1!' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('blocks duplicate submissions while login is pending', async () => {
    let resolve;
    authApi.login.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    await renderLogin();
    fill();
    const form = screen.getByLabelText('Password').closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(authApi.login).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Signing in...' })).toBeDisabled();
    expect(screen.getByLabelText('Email address')).toBeDisabled();
    await act(async () => resolve(user));
    expect(await screen.findByText('Dashboard route')).toBeInTheDocument();
  });

  it('toggles password visibility without changing or submitting the password', async () => {
    await renderLogin();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText('Password')).toHaveValue(' Aa1! ');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(authApi.login).not.toHaveBeenCalled();
  });
});
