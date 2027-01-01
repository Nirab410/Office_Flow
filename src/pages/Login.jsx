/** Sign in through the OfficeFlow API; no demo account or browser-stored role is trusted. */
import { useRef, useState } from 'react';
import { Alert, Button, Card, Col, Container, Form, InputGroup, Row, Spinner } from 'react-bootstrap';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { useAuth } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';

export default function Login() {
  const { currentUser, login, isLoading, authError, recheckSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const inFlight = useRef(false);

  if (currentUser) return <Navigate replace to="/dashboard" />;
  if (isLoading) return <main role="status" className="p-5 text-center">Checking your sign-in...</main>;

  const updateField = (field, value) => {
    setForm(previous => ({ ...previous, [field]: value }));
    setErrors(previous => ({ ...previous, [field]: '', form: '' }));
  };

  const handleSubmit = async event => {
    event.preventDefault();
    if (inFlight.current) return;
    const nextErrors = {};
    const email = form.email.trim().toLowerCase();
    if (!email) nextErrors.email = 'Email is required.';
    else if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) nextErrors.email = 'Enter a valid email address.';
    if (!form.password) nextErrors.password = 'Password is required.';
    else if (Array.from(form.password).length > 128) nextErrors.password = 'Password must be at most 128 characters.';
    if (Object.keys(nextErrors).length) { setErrors(nextErrors); return; }
    inFlight.current = true;
    setIsSubmitting(true);
    setErrors({});
    try {
      const user = await login({ email, password: form.password });
      setForm(previous => ({ ...previous, password: '' }));
      setShowPassword(false);
      toast.success(`Welcome back, ${user.name}.`);
      const from = location.state?.from;
      const path = from?.pathname;
      const destination = typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')
        && !['/login', '/signup'].includes(path) ? `${path}${from.search ?? ''}${from.hash ?? ''}` : '/dashboard';
      navigate(destination, { replace: true });
    } catch (error) {
      const fields = error instanceof ApiError ? error.fieldErrors : {};
      setErrors({ ...Object.fromEntries(Object.entries(fields).filter(([field]) => ['email', 'password'].includes(field))),
        form: error instanceof ApiError ? error.message : 'Unable to sign in. Please try again.' });
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <main className="d-flex min-vh-100 align-items-center bg-light py-4">
      <Container><Row className="justify-content-center"><Col lg={10} xl={8}>
        <Card className="overflow-hidden border-0 shadow-sm"><Row className="g-0">
          <Col className="d-flex flex-column justify-content-center bg-dark text-white p-4 p-md-5" md={5}>
            <div className="mb-4"><div className="fw-bold fs-2">OfficeFlow</div><div className="text-white-50">Smart office operations</div></div>
            <h1 className="h3">Welcome back</h1><p className="mb-0 text-white-50">Sign in to manage tasks, leave requests and your office workspace.</p>
          </Col>
          <Col md={7}><Card.Body className="p-4 p-md-5">
            <div className="mb-4"><h2 className="h4 mb-1">Sign in to your account</h2><p className="text-secondary mb-0">Use your registered email and password. Confirm your email first if required.</p></div>
            {authError && <Alert variant="warning">{authError} <Button variant="link" onClick={() => recheckSession(true)}>Check again</Button></Alert>}
            {errors.form && <Alert variant="danger">{errors.form}</Alert>}
            <Form noValidate onSubmit={handleSubmit}>
              <fieldset disabled={isSubmitting}>
                <Form.Group className="mb-3" controlId="login-email">
                  <Form.Label>Email address</Form.Label>
                  <Form.Control autoComplete="email" isInvalid={Boolean(errors.email)} onChange={event => updateField('email', event.target.value)} placeholder="you@example.com" type="email" value={form.email} />
                  <Form.Control.Feedback type="invalid">{errors.email}</Form.Control.Feedback>
                </Form.Group>
                <Form.Group className="mb-4" controlId="login-password">
                  <Form.Label>Password</Form.Label>
                  <InputGroup hasValidation>
                    <Form.Control autoComplete="current-password" isInvalid={Boolean(errors.password)} onChange={event => updateField('password', event.target.value)} type={showPassword ? 'text' : 'password'} value={form.password} />
                    <Button type="button" variant="outline-secondary" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} aria-controls="login-password" onClick={() => setShowPassword(value => !value)}>{showPassword ? 'Hide' : 'Show'}</Button>
                    <Form.Control.Feedback type="invalid">{errors.password}</Form.Control.Feedback>
                  </InputGroup>
                </Form.Group>
                <Button className="w-100" disabled={isSubmitting} type="submit">{isSubmitting ? <><Spinner animation="border" aria-hidden="true" className="me-2" size="sm" />Signing in...</> : 'Sign in'}</Button>
              </fieldset>
            </Form>
            <div className="mt-4 text-center small"><span className="text-secondary">Need an account? </span><Link to="/signup" className="fw-semibold text-decoration-none">Sign up</Link></div>
          </Card.Body></Col>
        </Row></Card>
      </Col></Row></Container>
    </main>
  );
}
