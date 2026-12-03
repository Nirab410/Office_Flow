/**
 * Sidebar.jsx — Primary navigation (fixed desktop rail + mobile offcanvas).
 *
 * Renders the workspace links filtered by the active role, plus the product
 * masthead. The same body feeds both the desktop rail and the mobile drawer.
 */
import { BarChart3, CalendarDays, FileCheck2, Home, Headset, ListChecks, Monitor, Package, Receipt, Settings, UserCog, UserRound, Users } from 'lucide-react';
import { Nav, Offcanvas } from 'react-bootstrap';
import { NavLink } from 'react-router-dom';

import { useAuth } from '../context/AuthContext.jsx';

/** Sidebar links; an optional `roles` array restricts an item to those roles. */
const primaryLinks = [
  { label: 'Dashboard', to: '/dashboard', icon: Home },
  { label: 'Task Management', to: '/tasks', icon: ListChecks },
  { label: 'Leave Management', to: '/leaves', icon: Users },
  { label: 'Meeting Rooms', to: '/rooms', icon: Monitor },
  { label: 'Equipment', to: '/equipment', icon: Package },
  { label: 'Service Requests', to: '/requests', icon: Headset },
  { label: 'Document Approval', to: '/documents', icon: FileCheck2 },
  { label: 'Expenses', to: '/expenses', icon: Receipt },
  { label: 'Shift Scheduling', to: '/shifts', icon: CalendarDays },
  { label: 'Employee Directory', to: '/employees', icon: Users, roles: ['hr', 'admin'] },
  { label: 'Analytics', to: '/analytics', icon: BarChart3, roles: ['manager', 'hr', 'admin'] },
  { label: 'User Management', to: '/users', icon: UserCog, roles: ['admin'] },
  { label: 'System Settings', to: '/settings', icon: Settings, roles: ['admin'] },
  { label: 'My Profile', to: '/profile', icon: UserRound },
];

/**
 * Shared sidebar body used by both the desktop rail and the mobile drawer.
 *
 * @param {{ onNavigate?: Function }} props
 * @param {Function} [props.onNavigate] - Invoked on link click (closes the drawer).
 * @returns {JSX.Element} The navigation column.
 */
function SidebarContent({ onNavigate }) {
  const { currentUser } = useAuth();
  return (
    <div className="d-flex h-100 flex-column p-3" style={{ backgroundColor: '#1E293B' }}>
      <div className="mb-4 px-2">
        <div className="fw-bold fs-4 text-white">OfficeFlow</div>
        <small className="text-white-50">Smart office operations</small>
      </div>

      <Nav className="flex-column gap-1">
        {/* Hide links whose role restriction excludes the active role. */}
        {primaryLinks.filter((link) => !link.roles || link.roles.includes(currentUser?.role)).map(({ label, to, icon: Icon }) => (
          <Nav.Link
            as={NavLink}
            className="sidebar-link d-flex align-items-center gap-2 rounded px-3 py-2 text-white-50"
            end={to === '/dashboard'}
            key={to}
            onClick={onNavigate}
            to={to}
          >
            <Icon size={18} />
            <span>{label}</span>
          </Nav.Link>
        ))}
      </Nav>

      <div className="mt-auto px-2 pt-4 text-white-50" style={{ fontSize: '0.75rem' }}>
        Full Frontend Prototype
      </div>
    </div>
  );
}

/**
 * Navigation sidebar: a permanent rail on large screens, an offcanvas drawer below.
 *
 * @param {{ showMobile?: boolean, onHide?: Function }} props
 * @param {boolean} [props.showMobile] - Controls mobile drawer visibility.
 * @param {Function} [props.onHide] - Closes the mobile drawer.
 * @returns {JSX.Element}
 */
export default function Sidebar({ showMobile = false, onHide }) {
  return (
    <>
      <aside className="d-none d-lg-flex flex-shrink-0" style={{ width: 264 }}>
        <SidebarContent />
      </aside>
      <Offcanvas className="text-white" onHide={onHide} show={showMobile} style={{ backgroundColor: '#1E293B' }}>
        <Offcanvas.Header closeButton closeVariant="white">
          <Offcanvas.Title>OfficeFlow</Offcanvas.Title>
        </Offcanvas.Header>
        <Offcanvas.Body className="p-0">
          <SidebarContent onNavigate={onHide} />
        </Offcanvas.Body>
      </Offcanvas>
    </>
  );
}
