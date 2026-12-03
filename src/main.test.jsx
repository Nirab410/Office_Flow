/**
 * main.test.jsx — Integration tests for routing, role guards, the app shell and notifications.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from './main.jsx';

/**
 * Seed a signed-in employee session in sessionStorage.
 */
function demoSession() {
  sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: 'employee-1', name: 'Ayesha Rahman', role: 'employee' }));
}

describe('OfficeFlow integration', () => {
  it.each([
    ['admin', '/users', 'User Management'], ['admin', '/settings', 'System Settings'],
    ['admin', '/employees', 'Employee Directory'], ['admin', '/analytics', 'Analytics'],
    ['hr', '/employees', 'Employee Directory'], ['hr', '/analytics', 'Analytics'],
    ['manager', '/analytics', 'Analytics'], ['employee', '/profile', 'My Profile'],
    ['employee', '/expenses', 'Expense Management'], ['employee', '/shifts', 'Shift Scheduling'],
  ])('allows %s to open %s', async (role, path, heading) => {
    sessionStorage.setItem('officeflow:demo-session', JSON.stringify({ id: `${role}-1`, name: 'Route Tester', role }));
    window.history.replaceState({}, '', path);
    render(<App />);
    expect(await screen.findByRole('heading', { name: heading, level: 1 })).toBeInTheDocument();
    expect(window.location.pathname).toBe(path);
  });
  it('renders the configured office announcement', async () => {
    demoSession();
    localStorage.setItem('officeflow:settings', JSON.stringify({ announcement: 'Office closes at 4 PM' }));
    window.history.replaceState({}, '', '/dashboard');
    render(<App />);
    expect(await screen.findByText('Office closes at 4 PM')).toBeInTheDocument();
  });
  it.each(['/users', '/settings', '/employees', '/analytics'])('shows Access Denied for unauthorized direct navigation to %s', async (path) => {
    demoSession();
    window.history.replaceState({}, '', path);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Access Denied' })).toBeInTheDocument();
    expect(window.location.pathname).toBe(path);
  });
  it('renders a dedicated not-found page instead of silently redirecting', async () => {
    window.history.replaceState({}, '', '/not-an-officeflow-route');
    render(<App />);
    expect(await screen.findByRole('heading', { name: /Page not found/i })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/not-an-officeflow-route');
  });
  it('redirects signed-out users away from protected pages', async () => {
    window.history.replaceState({}, '', '/tasks');
    render(<App />);
    expect(await screen.findByText('Sign in to your account')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
  });

  it('uses the real navbar role switcher and signs out', async () => {
    demoSession();
    window.history.replaceState({}, '', '/dashboard');
    render(<App />);
    expect(await screen.findByText('Pending Tasks')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Demo role' }), { target: { value: 'manager' } });
    expect(await screen.findByText('Team Members')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Sign in to your account')).toBeInTheDocument();
    expect(sessionStorage.getItem('officeflow:demo-session')).toBeNull();
  });

  it('navigates from the mobile drawer to a feature page', async () => {
    demoSession();
    window.history.replaceState({}, '', '/dashboard');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open navigation' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('link', { name: 'Meeting Rooms' }));
    expect(await screen.findByRole('heading', { name: 'Meeting Room Booking' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/rooms');
  });
});
