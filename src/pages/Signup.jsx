
/**
 * Signup.jsx — Registration through the OfficeFlow API.
 *
 * Provides the registration form UI and validates user input.
 * The server owns account creation, Employee role assignment and email confirmation.
 */
import { useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Container,
  Form,
  InputGroup,
  Row,
  Spinner,
} from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { ApiError, postJson } from '../services/apiClient.js';

const SPECIAL_CHARACTERS = "!@#$%^&*()_+-=[]{};'\":|<>?,./`~";

export default function Signup() {
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  });

  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const inFlight = useRef(false);
  const passwordLength = Array.from(form.password).length;
  const passwordRules = [
    { id: 'length', label: '6-10 characters', met: passwordLength >= 6 && passwordLength <= 10,
      error: passwordLength < 6 ? 'Password must be at least 6 characters.' : 'Password must be at most 10 characters.' },
    { id: 'uppercase', label: 'One uppercase letter (A-Z)', met: /[A-Z]/.test(form.password),
      error: 'Include at least one uppercase letter (A-Z).' },
    { id: 'lowercase', label: 'One lowercase letter (a-z)', met: /[a-z]/.test(form.password),
      error: 'Include at least one lowercase letter (a-z).' },
    { id: 'number', label: 'One number (0-9)', met: /[0-9]/.test(form.password),
      error: 'Include at least one number (0-9).' },
    { id: 'special', label: 'One special character (e.g. ! @ #)',
      met: Array.from(form.password).some(character => SPECIAL_CHARACTERS.includes(character)),
      error: 'Include at least one special character (for example !, @ or #).' },
  ];

  const updateField = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '', form: '' }));
    setMessage('');
  };

  const validate = () => {
    const nextErrors = {};

    if (!form.name.trim()) {
      nextErrors.name = 'Full name is required.';
    } else if (Array.from(form.name.trim()).length > 120) {
      nextErrors.name = 'Name must not exceed 120 characters.';
    }

    if (!form.email.trim()) {
      nextErrors.email = 'Email is required.';
    } else if (form.email.trim().length > 254 || !/^\S+@\S+\.\S+$/.test(form.email.trim())) {
      nextErrors.email = 'Enter a valid email address.';
    }

    if (!form.password) {
      nextErrors.password = 'Password is required.';
    } else {
      const unmet = passwordRules.find(rule => !rule.met);
      if (unmet) nextErrors.password = unmet.error;
    }

    if (!form.confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm your password.';
    } else if (form.password !== form.confirmPassword) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }

    return nextErrors;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (inFlight.current) return;
    setMessage('');

    const nextErrors = validate();

    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    inFlight.current = true;
    setIsSubmitting(true);
    setErrors({});
    try {
      const result = await postJson('/auth/register', {
        name: form.name.trim(), email: form.email.trim(), password: form.password,
      });
      if (typeof result?.message !== 'string' || !result.message.trim()) throw new ApiError('We could not confirm your registration. Please try again.');
      setMessage(result.message);
      setForm(previous => ({ ...previous, password: '', confirmPassword: '' }));
      setShowPassword(false);
      setShowConfirmPassword(false);
    } catch (error) {
      const fields = error instanceof ApiError ? error.fieldErrors : {};
      const nextErrors = Object.fromEntries(['name', 'email', 'password', 'confirmPassword']
        .filter(field => typeof fields[field] === 'string').map(field => [field, fields[field]]));
      setErrors({ ...nextErrors, form: error instanceof ApiError ? error.message : 'Registration could not be completed. Please try again.' });
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <main className="d-flex min-vh-100 align-items-center bg-light py-4">
      <Container>
        <Row className="justify-content-center">
          <Col lg={10} xl={8}>
            <Card className="overflow-hidden border-0 shadow-sm">
              <Row className="g-0">
                <Col
                  className="d-flex flex-column justify-content-center bg-dark text-white p-4 p-md-5"
                  md={5}
                >
                  <div className="mb-4">
                    <div className="fw-bold fs-2">OfficeFlow</div>
                    <div className="text-white-50">
                      Smart office operations
                    </div>
                  </div>

                  <h1 className="h3">Join OfficeFlow</h1>

                  <p className="mb-0 text-white-50">
                    Create your account to manage tasks, leave requests and
                    your office workspace.
                  </p>
                </Col>

                <Col md={7}>
                  <Card.Body className="p-4 p-md-5">
                    <div className="mb-4">
                      <h2 className="h4 mb-1">Create your account</h2>
                      <p className="text-secondary mb-0">
                        Enter your information to get started.
                      </p>
                    </div>

                    {message && (
                      <Alert variant="info">{message}</Alert>
                    )}

                    {errors.form && (
                      <Alert variant="danger">{errors.form}</Alert>
                    )}

                    <Form noValidate onSubmit={handleSubmit}>
                      <fieldset disabled={isSubmitting}>
                      <Form.Group className="mb-3" controlId="signup-name">
                        <Form.Label>Full name</Form.Label>
                        <Form.Control
                          autoComplete="name"
                          isInvalid={Boolean(errors.name)}
                          onChange={(event) =>
                            updateField('name', event.target.value)
                          }
                          placeholder="Enter your full name"
                          type="text"
                          value={form.name}
                        />
                        <Form.Control.Feedback type="invalid">
                          {errors.name}
                        </Form.Control.Feedback>
                      </Form.Group>

                      <Form.Group className="mb-3" controlId="signup-email">
                        <Form.Label>Email address</Form.Label>
                        <Form.Control
                          autoComplete="email"
                          isInvalid={Boolean(errors.email)}
                          onChange={(event) =>
                            updateField('email', event.target.value)
                          }
                          placeholder="you@officeflow.test"
                          type="email"
                          value={form.email}
                        />
                        <Form.Control.Feedback type="invalid">
                          {errors.email}
                        </Form.Control.Feedback>
                      </Form.Group>

                      <Form.Group className="mb-3" controlId="signup-password">
                        <Form.Label>Password</Form.Label>
                        <InputGroup hasValidation>
                          <Form.Control
                            autoComplete="new-password"
                            aria-describedby={errors.password ? 'signup-password-rules signup-password-error' : 'signup-password-rules'}
                            aria-invalid={Boolean(errors.password)}
                            isInvalid={Boolean(errors.password)}
                            onChange={(event) => updateField('password', event.target.value)}
                            type={showPassword ? 'text' : 'password'}
                            value={form.password}
                          />
                          <Button
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            aria-pressed={showPassword}
                            aria-controls="signup-password"
                            disabled={isSubmitting}
                            onClick={() => setShowPassword(previous => !previous)}
                            type="button"
                            variant="outline-secondary"
                          >
                            {showPassword ? 'Hide' : 'Show'}
                          </Button>
                          <Form.Control.Feedback id="signup-password-error" type="invalid">
                            {errors.password}
                          </Form.Control.Feedback>
                        </InputGroup>
                        <div id="signup-password-rules" className="mt-2 small" aria-live="polite">
                          <div className="d-flex justify-content-between text-secondary">
                            <span>Password requirements</span>
                            <span>{passwordLength}/10 characters</span>
                          </div>
                          <ul aria-label="Password requirements" className="list-unstyled mb-0 mt-1">
                            {passwordRules.map(rule => (
                              <li key={rule.id} className={!form.password ? 'text-secondary' : rule.met ? 'text-success' : 'text-danger'}>
                                <span aria-hidden="true">{rule.met ? '✓' : '○'}</span>{' '}
                                {rule.label}
                                <span className="visually-hidden">{rule.met ? ' — met' : ' — not met'}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </Form.Group>

                      <Form.Group className="mb-4" controlId="signup-confirm-password">
                        <Form.Label>Confirm password</Form.Label>
                        <InputGroup hasValidation>
                          <Form.Control
                            autoComplete="new-password"
                            aria-invalid={Boolean(errors.confirmPassword)}
                            aria-describedby={errors.confirmPassword ? 'signup-confirm-password-error' : undefined}
                            isInvalid={Boolean(errors.confirmPassword)}
                            onChange={(event) => updateField('confirmPassword', event.target.value)}
                            type={showConfirmPassword ? 'text' : 'password'}
                            value={form.confirmPassword}
                          />
                          <Button
                            aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                            aria-pressed={showConfirmPassword}
                            aria-controls="signup-confirm-password"
                            disabled={isSubmitting}
                            onClick={() => setShowConfirmPassword(previous => !previous)}
                            type="button"
                            variant="outline-secondary"
                          >
                            {showConfirmPassword ? 'Hide' : 'Show'}
                          </Button>
                          <Form.Control.Feedback id="signup-confirm-password-error" type="invalid">
                            {errors.confirmPassword}
                          </Form.Control.Feedback>
                        </InputGroup>
                      </Form.Group>

                      <Button className="w-100" disabled={isSubmitting} type="submit">
                        {isSubmitting ? <><Spinner animation="border" aria-hidden="true" className="me-2" size="sm" />Creating account...</> : 'Create account'}
                      </Button>
                      </fieldset>
                    </Form>

                    <div className="mt-4 text-center small">
                      <span className="text-secondary">
                        Already have an account?{' '}
                      </span>
                      <Link to="/login" className="fw-semibold text-decoration-none">
                        Sign in
                      </Link>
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
