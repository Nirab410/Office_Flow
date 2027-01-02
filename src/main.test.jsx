/**
 * main.test.jsx — Integration tests for routing, role guards, the app shell and notifications.
 *
 * Test file: verifies observable behaviour of the corresponding module.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './main.jsx';
import { authApi } from './services/authApi.js';
import { taskApi } from './services/taskApi.js';
import { roomApi } from './services/roomApi.js';

vi.mock('./services/authApi.js', () => ({ authApi: { loadSession: vi.fn(), login: vi.fn(), logout: vi.fn() } }));
vi.mock('./services/taskApi.js', async importOriginal => ({
  ...await importOriginal(), taskApi: { listTasks: vi.fn() },
}));
vi.mock('./services/roomApi.js', async importOriginal => ({ ...await importOriginal(), roomApi: { listRooms: vi.fn(), listBookings: vi.fn() } }));
let verifiedUser;
beforeEach(() => {
  verifiedUser = null;
  vi.resetAllMocks();
  authApi.loadSession.mockImplementation(async () => verifiedUser);
  authApi.logout.mockImplementation(async () => { verifiedUser = null; return { message: 'Signed out.' }; });
  taskApi.listTasks.mockResolvedValue({ tasks: [], pagination: { limit: 20, hasMore: false, nextBeforeId: null } });
  roomApi.listRooms.mockResolvedValue({ rooms: [], pagination: { limit: 20, hasMore: false, nextAfterId: null } });
  roomApi.listBookings.mockResolvedValue({ bookings: [], pagination: { limit: 20, hasMore: false, nextCursor: null } });
});

/**
 * Supply a verified employee identity through the fake HTTP adapter.
 */
function demoSession() {
  verifiedUser = { id: 'employee-1', name: 'Ayesha Rahman', email: 'ayesha@example.test', role: 'employee', active: true };
}

describe('OfficeFlow integration', () => {
  it('loads database task records through the authenticated task route', async () => {
    demoSession();
    taskApi.listTasks.mockResolvedValue({ tasks: [{ id: 9, title: 'Server route task', description: 'From the task API',
      priority: 'high', status: 'pending', dueDate: '2027-01-05', assignees: [{ id: 'employee-1', name: 'Ayesha' }] }],
    pagination: { limit: 20, hasMore: false, nextBeforeId: null } });
    window.history.replaceState({}, '', '/tasks');
    render(<App />);
    expect(await screen.findByText('Server route task')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/tasks');
    expect(taskApi.listTasks).toHaveBeenCalled();
    expect(screen.queryByText('Prepare monthly report')).not.toBeInTheDocument();
  });
  it.each([
    ['admin', '/users', 'User Management'], ['admin', '/settings', 'System Settings'],
    ['admin', '/employees', 'Employee Directory'], ['admin', '/analytics', 'Analytics'],
    ['hr', '/employees', 'Employee Directory'], ['hr', '/analytics', 'Analytics'],
    ['manager', '/analytics', 'Analytics'], ['employee', '/profile', 'My Profile'],
    ['employee', '/expenses', 'Expense Management'], ['employee', '/shifts', 'Shift Scheduling'],
  ])('allows %s to open %s', async (role, path, heading) => {
    verifiedUser = { id: `${role}-1`, name: 'Route Tester', email: 'tester@example.test', role, active: true };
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

  it('shows the server role without a demo switcher and signs out through the API', async () => {
    demoSession();
    window.history.replaceState({}, '', '/dashboard');
    render(<App />);
    expect(await screen.findByText('Pending Tasks')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Demo role' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Sign in to your account')).toBeInTheDocument();
    expect(sessionStorage.getItem('officeflow:demo-session')).toBeNull();
    expect(authApi.logout).toHaveBeenCalledTimes(1);
  });

  it('keeps the user signed in and offers retry when server-side logout fails', async () => {
    demoSession();
    authApi.logout.mockRejectedValueOnce(new Error('offline'));
    window.history.replaceState({}, '', '/dashboard');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/Sign out could not be completed/)).toBeInTheDocument();
    expect(window.location.pathname).toBe('/dashboard');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Sign in to your account')).toBeInTheDocument();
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
