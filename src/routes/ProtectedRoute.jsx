/**
 * ProtectedRoute.jsx — Authentication/authorization gate for private pages.
 *
 * Redirects signed-out visitors to the login page (remembering where they were
 * headed) and shows an access-denied card when the active role is not allowed.
 * Server APIs independently enforce authorization for every protected operation.
 */
import { Link, Navigate, useLocation } from 'react-router-dom';
import { Alert, Button } from 'react-bootstrap';

import { useAuth } from '../context/AuthContext.jsx';

/**
 * @param {{ children: JSX.Element, allowedRoles?: string[] }} props
 * @param {JSX.Element} props.children - Page rendered when access is allowed.
 * @param {string[]} [props.allowedRoles] - Roles permitted to view the page.
 * @returns {JSX.Element} The guarded child, a redirect, or an access-denied message.
 */
export default function ProtectedRoute({ children, allowedRoles }) {
  const { currentUser, isLoading, authError, recheckSession } = useAuth();
  const location = useLocation();

  if (isLoading) return <main role="status" className="p-5 text-center">Checking your sign-in...</main>;
  if (!currentUser && authError) return <main className="container py-5"><Alert variant="warning">{authError}<div><Button onClick={() => recheckSession(true)}>Try again</Button></div></Alert></main>;

  // Not signed in: bounce to login and remember the attempted destination.
  if (!currentUser) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  // Signed in but wrong role: render an explicit access-denied card.
  if (allowedRoles?.length && !allowedRoles.includes(currentUser.role)) {
    return <main className="container py-5"><div className="card border-0 shadow-sm p-4"><h1 className="h3">Access Denied</h1><p className="text-secondary">Your current role cannot access this page.</p><Link to="/dashboard">Back to dashboard</Link></div></main>;
  }

  return children;
}
