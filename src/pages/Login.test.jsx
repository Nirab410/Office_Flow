/**
 * Login.test.jsx — Tests for demo sign-in validation and redirect behaviour.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Login from './Login.jsx';
import { AuthProvider } from '../context/AuthContext.jsx';

/**
 * Render the login page in a memory router with a dashboard stub.
 */
function renderLogin() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/dashboard" element={<div>Dashboard route</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('Login', () => {
  it('shows inline validation for empty fields', () => {
    renderLogin();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(screen.getByText('Email is required.')).toBeInTheDocument();
    expect(screen.getByText('Password is required.')).toBeInTheDocument();
  });

  it('signs in with demo credentials and redirects to the dashboard', async () => {
    renderLogin();

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'employee@officeflow.test' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'demo123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(screen.getByText('Dashboard route')).toBeInTheDocument());
  });
});
