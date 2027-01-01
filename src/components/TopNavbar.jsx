/**
 * TopNavbar.jsx — Application header for authenticated pages.
 *
 * Shows the current page title, the notification dropdown (scoped to the
 * viewer) and the profile/sign-out controls.
 */
import { Bell, Menu, UserRound } from 'lucide-react';
import { useRef, useState } from 'react';
import { Alert, Badge, Button, Container, Dropdown, Nav, Navbar } from 'react-bootstrap';
import { Link, useLocation } from 'react-router-dom';

import { ROLE_LABELS, ROLES, useAuth } from '../context/AuthContext.jsx';
import { useDemoState } from '../services/useDemoState.js';
import { getOfficeEvents, useOfficeData } from '../services/useOfficeData.js';

/**
 * @param {{ onMenuClick?: Function }} props
 * @param {Function} [props.onMenuClick] - Opens the mobile navigation drawer.
 * @returns {JSX.Element} The navbar.
 */
export default function TopNavbar({ onMenuClick }) {
  const { pathname } = useLocation();
  // Human-readable page title for the current route, falling back to the app name.
  const pageTitle = {
    '/': 'Dashboard',
    '/dashboard': 'Dashboard',
    '/tasks': 'Task Management',
    '/leaves': 'Leave Management',
    '/rooms': 'Meeting Rooms',
    '/equipment': 'Equipment',
    '/requests': 'Service Requests',
    '/documents': 'Document Approval',
    '/users': 'User Management', '/settings': 'System Settings', '/employees': 'Employee Directory',
    '/profile': 'My Profile', '/expenses': 'Expense Requests', '/shifts': 'Shift Scheduling', '/analytics': 'Analytics',
  }[pathname] ?? 'OfficeFlow';
  const { currentUser, logout } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const pendingLogout = useRef(false);
  async function signOut() {
    if (pendingLogout.current) return;
    pendingLogout.current = true;
    setSigningOut(true);
    setLogoutError('');
    try { await logout(); }
    catch { setLogoutError('Sign out could not be completed. Please try again.'); }
    finally { pendingLogout.current = false; setSigningOut(false); }
  }
  const data = useOfficeData();
  const events = getOfficeEvents(data, currentUser).slice(0, 30);
  const [read, setRead] = useDemoState(`notification-read:${currentUser?.id ?? 'guest'}`, []);
  // Unread = events the viewer has not marked read yet.
  const unread = events.filter((event) => !read.includes(event.id)).length;
  // Route each feed module resolves to when its notification is clicked.
  const eventPath = { tasks: '/tasks', leaves: '/leaves', bookings: '/rooms', equipment: '/equipment', 'equipment-requests': '/equipment', 'service-requests': '/requests', documents: '/documents', expenses: '/expenses', shifts: '/shifts', shiftSwaps: '/shifts', users: '/employees', rooms: '/rooms' };

  return (
    <Navbar bg="white" className="border-bottom py-3" expand="lg">
      <Container fluid>
        <Button aria-label="Open navigation" className="d-lg-none me-2" onClick={onMenuClick} variant="outline-secondary">
          <Menu size={19} />
        </Button>
        <Navbar.Brand className="fw-semibold">{pageTitle}</Navbar.Brand>

        <Nav className="ms-auto flex-row flex-wrap align-items-center justify-content-end gap-2">
          <Dropdown align="end">
            <Dropdown.Toggle aria-label={`Notifications, ${unread} unread`} variant="outline-secondary" size="sm" className="d-flex align-items-center gap-1">
              <Bell size={18} />{unread > 0 && <Badge bg="danger">{unread}</Badge>}
            </Dropdown.Toggle>
            <Dropdown.Menu className="notification-menu shadow p-0">
              <div className="p-3 border-bottom d-flex align-items-center justify-content-between gap-3">
                <strong>Recent notifications</strong>
                <Button size="sm" variant="link" className="p-0" onClick={() => setRead((previous) => [...new Set([...previous, ...events.map((event) => event.id)])].slice(-500))}>Mark all as read</Button>
              </div>
              <div className="notification-list">
                {events.length ? events.map((event) => (
                  <Dropdown.Item as={Link} to={eventPath[event.module] ?? '/dashboard'} key={event.id} className={`text-wrap py-2 border-bottom ${read.includes(event.id) ? '' : 'bg-primary-subtle'}`}>
                    <div className="small fw-semibold">{event.title}</div>
                    <div className="small text-secondary">{event.type} · {event.status}</div>
                  </Dropdown.Item>
                )) : <p className="text-secondary small p-3 mb-0">No notifications yet.</p>}
              </div>
            </Dropdown.Menu>
          </Dropdown>
          <Link to="/profile" aria-label="My profile" className="d-flex align-items-center gap-2 border-start ps-2 text-decoration-none text-dark">
            <UserRound className="text-secondary" size={19} />
            <div className="d-none d-md-block lh-sm">
              <div className="fw-semibold small">{currentUser?.name ?? 'Your account'}</div>
              <div className="text-secondary" style={{ fontSize: '0.72rem' }}>
                {ROLE_LABELS[currentUser?.role] ?? ROLE_LABELS[ROLES.EMPLOYEE]}
              </div>
            </div>
          </Link>
          <Button aria-label="Sign out" className="ms-1" disabled={signingOut} onClick={signOut} size="sm" variant="outline-secondary">
            {signingOut ? 'Signing out...' : 'Sign out'}
          </Button>
          {logoutError && <Alert className="mb-0" variant="danger">{logoutError}</Alert>}
        </Nav>
      </Container>
    </Navbar>
  );
}
