/**
 * Login.jsx — Demo sign-in screen.
 *
 * Validates the email/password shape, resolves a demo account via
 * `getDemoUser` and establishes the session. Lists the demo accounts so the
 * prototype is easy to explore. Authentication is simulated only.
 */
import { useState } from 'react';
import { Alert, Button, Card, Col, Container, Form, Row, Spinner } from 'react-bootstrap';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';

import { useAuth } from '../context/AuthContext.jsx';
import { getDemoUser } from '../services/mockData.js';

/**
 * Render the sign-in page.
 *
 * @returns {JSX.Element} The login card, or a redirect when already signed in.
 */
export default function Login() {
  const { currentUser, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Already signed in: send straight to the dashboard.
  if (currentUser) {
    return <Navigate replace to="/dashboard" />;
  }

  /**
   * Update one form field and clear its validation message.
   * @param {string} field - Field name.
   * @param {string} value - New value.
   * @returns {void}
   */
  const updateField = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '', form: '' }));
  };

  /**
   * Validate the login form (basic email shape and a non-empty password).
   * @returns {Object} Map of field → error message (empty when valid).
   */
  const validate = () => {
    const nextErrors = {};

    if (!form.email.trim()) {
      nextErrors.email = 'Email is required.';
    } else if (!/^\S+@\S+\.\S+$/.test(form.email)) {
      nextErrors.email = 'Enter a valid email address.';
    }

    if (!form.password) {
      nextErrors.password = 'Password is required.';
    }

    return nextErrors;
  };

  /**
   * Resolve the demo account and start the session, then navigate to the
   * originally requested page (or the dashboard).
   * @param {Object} event - Form submit event.
   * @returns {Promise<void>}
   */
  const handleSubmit = async (event) => {
    event.preventDefault();
    const nextErrors = validate();

    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    setIsSubmitting(true);
    // Simulate a network round-trip so the button shows its loading state.
    await new Promise((resolve) => setTimeout(resolve, 250));
    const user = getDemoUser(form.email.trim().toLowerCase(), form.password);

    if (!user) {
      setErrors({ form: 'Invalid email or password.' });
      setIsSubmitting(false);
      return;
    }

    login(user);
    toast.success(`Welcome back, ${user.name}.`);
    const destination = location.state?.from?.pathname ?? '/dashboard';
    navigate(destination, { replace: true });
  };

  return (
    <main className="d-flex min-vh-100 align-items-center bg-light py-4">
      <Container>
        <Row className="justify-content-center">
          <Col lg={10} xl={8}>
            <Card className="overflow-hidden border-0 shadow-sm">
              <Row className="g-0">
                <Col className="d-flex flex-column justify-content-center bg-dark text-white p-4 p-md-5" md={5}>
                  <div className="mb-4">
                    <div className="fw-bold fs-2">OfficeFlow</div>
                    <div className="text-white-50">Smart office operations</div>
                  </div>
                  <h1 className="h3">Welcome back</h1>
                  <p className="mb-0 text-white-50">Sign in to manage tasks, leave requests and your office workspace.</p>
                </Col>
                <Col md={7}>
                  <Card.Body className="p-4 p-md-5">
                    <div className="mb-4">
                      <h2 className="h4 mb-1">Sign in to your account</h2>
                      <p className="text-secondary mb-0">Use one of the demo accounts for this prototype.</p>
                    </div>

                    {errors.form && <Alert variant="danger">{errors.form}</Alert>}

                    <Form noValidate onSubmit={handleSubmit}>
                      <Form.Group className="mb-3" controlId="login-email">
                        <Form.Label>Email address</Form.Label>
                        <Form.Control
                          autoComplete="email"
                          isInvalid={Boolean(errors.email)}
                          onChange={(event) => updateField('email', event.target.value)}
                          placeholder="you@officeflow.test"
                          type="email"
                          value={form.email}
                        />
                        <Form.Control.Feedback type="invalid">{errors.email}</Form.Control.Feedback>
                      </Form.Group>

                      <Form.Group className="mb-4" controlId="login-password">
                        <Form.Label>Password</Form.Label>
                        <Form.Control
                          autoComplete="current-password"
                          isInvalid={Boolean(errors.password)}
                          onChange={(event) => updateField('password', event.target.value)}
                          type="password"
                          value={form.password}
                        />
                        <Form.Control.Feedback type="invalid">{errors.password}</Form.Control.Feedback>
                      </Form.Group>

                      <Button className="w-100" disabled={isSubmitting} type="submit">
                        {isSubmitting ? (
                          <>
                            <Spinner animation="border" aria-hidden="true" className="me-2" size="sm" />
                            Signing in...
                          </>
                        ) : 'Sign in'}
                      </Button>
                    </Form>

                    <div className="mt-4 rounded bg-light p-3 small">
                      <div className="fw-semibold mb-2">Demo accounts</div>
                      <div className="text-secondary">Employee: employee@officeflow.test</div>
                      <div className="text-secondary">Manager: manager@officeflow.test</div>
                      <div className="text-secondary">HR: hr@officeflow.test</div>
                      <div className="text-secondary">Admin: admin@officeflow.test</div>
                      <div className="mt-1 text-secondary">Password: <code>demo123</code></div>
                    </div>
                  </Card.Body>
                </Col>
              </Row>
            </Card>
          </Col>
        </Row>
      </Container>
    </main>
  );
}
