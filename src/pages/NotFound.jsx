/**
 * NotFound.jsx — 404 fallback for unmatched routes.
 *
 * Offers a context-aware link back to the dashboard (signed in) or the login
 * page (signed out).
 */
import { Button, Card, Container } from 'react-bootstrap';
import { Link } from 'react-router-dom';

import { useAuth } from '../context/AuthContext.jsx';

/**
 * Render the not-found page.
 * @returns {JSX.Element} The 404 card.
 */
export default function NotFound() {
  const { currentUser } = useAuth();
  return <main className="min-vh-100 d-flex align-items-center bg-light py-5"><Container>
    <Card className="border-0 shadow-sm mx-auto text-center" style={{ maxWidth: 540 }}><Card.Body className="p-5">
      <p className="display-4 text-secondary">404</p><h1 className="h3">Page not found</h1>
      <p className="text-secondary">This address does not match an OfficeFlow page.</p>
      <Button as={Link} to={currentUser ? '/dashboard' : '/login'}>{currentUser ? 'Back to dashboard' : 'Go to sign in'}</Button>
    </Card.Body></Card>
  </Container></main>;
}
