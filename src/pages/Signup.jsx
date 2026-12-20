
/**
 * Signup.jsx — Demo registration screen.
 *
 * Provides the registration form UI and validates user input.
 * Backend registration is not connected yet.
 */
import { useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Container,
  Form,
  Row,
} from 'react-bootstrap';
import { Link } from 'react-router-dom';

export default function Signup() {
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  });

  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');

  const updateField = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '', form: '' }));
    setMessage('');
  };

  const validate = () => {
    const nextErrors = {};

    if (!form.name.trim()) {
      nextErrors.name = 'Full name is required.';
    } else if (form.name.trim().length > 120) {
      nextErrors.name = 'Name must not exceed 120 characters.';
    }

    if (!form.email.trim()) {
      nextErrors.email = 'Email is required.';
    } else if (!/^\S+@\S+\.\S+$/.test(form.email)) {
      nextErrors.email = 'Enter a valid email address.';
    }

    if (!form.password) {
      nextErrors.password = 'Password is required.';
    } else if (form.password.length < 15) {
      nextErrors.password = 'Password must be at least 15 characters.';
    } else if (new TextEncoder().encode(form.password).length > 72) {
      nextErrors.password = 'Password must not exceed 72 UTF-8 bytes.';
    }

    if (!form.confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm your password.';
    } else if (form.password !== form.confirmPassword) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }

    return nextErrors;
  };

  const handleSubmit = (event) => {
    event.preventDefault();

    const nextErrors = validate();

    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    setMessage(
      'Your information is valid, but registration is not connected to the backend yet.'
    );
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
                        <Form.Control
                          autoComplete="new-password"
                          isInvalid={Boolean(errors.password)}
                          onChange={(event) =>
                            updateField('password', event.target.value)
                          }
                          type="password"
                          value={form.password}
                        />
                        <Form.Control.Feedback type="invalid">
                          {errors.password}
                        </Form.Control.Feedback>
                        <Form.Text className="text-secondary">
                          Minimum 15 characters.
                        </Form.Text>
                      </Form.Group>

                      <Form.Group className="mb-4" controlId="signup-confirm-password">
                        <Form.Label>Confirm password</Form.Label>
                        <Form.Control
                          autoComplete="new-password"
                          isInvalid={Boolean(errors.confirmPassword)}
                          onChange={(event) =>
                            updateField('confirmPassword', event.target.value)
                          }
                          type="password"
                          value={form.confirmPassword}
                        />
                        <Form.Control.Feedback type="invalid">
                          {errors.confirmPassword}
                        </Form.Control.Feedback>
                      </Form.Group>

                      <Button className="w-100" type="submit">
                        Create account
                      </Button>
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
