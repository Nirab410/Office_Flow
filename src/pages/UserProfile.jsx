/**
 * UserProfile.jsx — Personal details, emergency contact and password UX.
 *
 * Lets the signed-in user edit their profile (kept in sync with the roster) and
 * exposes a clearly labelled, non-functional password-change simulation.
 */
import { useState } from 'react';
import { Alert, Badge, Button, Card, Col, Form, Row } from 'react-bootstrap';
import { LockKeyhole, UserRound } from 'lucide-react';

import { ROLE_LABELS, useAuth } from '../context/AuthContext.jsx';
import { demoUsers } from '../services/mockData.js';
import { useDemoState } from '../services/useDemoState.js';

/**
 * Render the profile page.
 *
 * @returns {JSX.Element} Profile summary, personal-info form and password panel.
 */
export default function UserProfile() {
  const { currentUser, updateProfile, canEditProfile } = useAuth();
  const [users, setUsers] = useDemoState('users', demoUsers);
  const user = users.find(item => item.id === currentUser?.id) ?? currentUser;
  const [form, setForm] = useState(() => ({ name: user?.name ?? '', email: user?.email ?? '', phone: user?.phone ?? '', department: user?.department ?? '', emergencyContactName: user?.emergencyContactName ?? '', emergencyContactPhone: user?.emergencyContactPhone ?? '' }));
  const [passwords, setPasswords] = useState({ next: '', confirm: '' });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  if (!currentUser) return <Alert variant="warning">Sign in to view your profile.</Alert>;
  if (canEditProfile === false) return <>
    <div className="mb-4"><h1 className="h3 mb-1">My Profile</h1><p className="text-secondary mb-0">Your OfficeFlow account details.</p></div>
    <Card className="border-0 shadow-sm"><Card.Body className="p-4"><h2 className="h5">{currentUser.name}</h2><p>{currentUser.email}</p><Badge bg="primary">{ROLE_LABELS[currentUser.role]}</Badge><p className="text-secondary mt-3 mb-0">Your role is managed by an administrator. Profile editing is not available yet.</p></Card.Body></Card>
  </>;
  /**
   * Validate and save personal details to both the roster and the session.
   * @param {Object} event - Form submit event.
   * @returns {void}
   */
  function save(event) {
    event.preventDefault();
    const details = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value.trim()]));
    if (!details.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email)) { setError('Enter your name and a valid email address.'); setMessage(''); return; }
    // Email must stay unique across the roster (case-insensitive).
    if (users.some(item => item.id !== currentUser.id && item.email.toLowerCase() === details.email.toLowerCase())) { setError('This email address is already in use.'); return; }
    // An emergency contact needs both a name and a phone number, or neither.
    if (Boolean(details.emergencyContactName) !== Boolean(details.emergencyContactPhone)) { setError('Provide both the emergency contact name and phone.'); setMessage(''); return; }
    details.emergencyContact = { name: details.emergencyContactName, phone: details.emergencyContactPhone };
    details.email = details.email.toLowerCase();
    setUsers(previous => previous.some(item => item.id === currentUser.id) ? previous.map(item => item.id === currentUser.id ? { ...item, ...details } : item) : [...previous, { ...currentUser, ...details, active: true }]);
    updateProfile?.(details);
    setError(''); setMessage('Profile saved.');
  }
  /**
   * Simulate a password change. Nothing is stored; demo sign-in still uses the
   * shared demo password.
   * @param {Object} event - Form submit event.
   * @returns {void}
   */
  function changePassword(event) {
    event.preventDefault();
    setPasswordMessage('');
    if (passwords.next.length < 8) { setPasswordError('Use at least 8 characters for the new password.'); return; }
    if (passwords.next !== passwords.confirm) { setPasswordError('Passwords do not match.'); return; }
    setPasswords({ next: '', confirm: '' });
    setPasswordError('');
    // Explicitly simulated: no credential is written anywhere.
    setPasswordMessage('Password change simulated. No password was stored; demo sign-in still uses demo123.');
  }

  /**
   * Render one labelled profile input bound to the form state.
   * @param {string} key - Form field key.
   * @param {string} label - Visible label.
   * @param {string} [type='text'] - Input type.
   * @returns {JSX.Element} The form group.
   */
  function field(key, label, type = 'text') {
    return <Form.Group controlId={`profile-${key}`} className="mb-3"><Form.Label>{label}</Form.Label><Form.Control type={type} value={form[key]} maxLength={120} onChange={event => { setForm(previous => ({ ...previous, [key]: event.target.value })); setMessage(''); }} /></Form.Group>;
  }
  return <>
    <div className="mb-4"><h1 className="h3 mb-1">My Profile</h1><p className="text-secondary mb-0">Keep your personal details and emergency contacts up to date.</p></div>
    <Row className="g-4"><Col lg={4}><Card className="border-0 shadow-sm"><Card.Body className="text-center p-4"><UserRound size={48} className="text-primary bg-primary-subtle rounded-circle p-2 mb-3" /><h2 className="h5">{user?.name}</h2><p className="small text-secondary text-break">{user?.email}</p><Badge bg="primary-subtle" text="primary">{ROLE_LABELS[currentUser.role]}</Badge><p className="text-secondary small mt-3 mb-0">Your role is managed by an administrator.</p></Card.Body></Card></Col><Col lg={8}>
      <Card className="border-0 shadow-sm mb-4"><Card.Body className="p-4"><h2 className="h5 mb-3">Personal information</h2>{error && <Alert variant="danger">{error}</Alert>}{message && <Alert variant="success" role="status">{message}</Alert>}<Form noValidate onSubmit={save}><Row><Col sm={6}>{field('name', 'Full name')}</Col><Col sm={6}>{field('email', 'Email address', 'email')}</Col><Col sm={6}>{field('phone', 'Phone number', 'tel')}</Col><Col sm={6}>{field('department', 'Department')}</Col></Row><h3 className="h6 border-top pt-4 mt-2">Emergency contact</h3><Row><Col sm={6}>{field('emergencyContactName', 'Emergency contact name')}</Col><Col sm={6}>{field('emergencyContactPhone', 'Emergency contact phone', 'tel')}</Col></Row><div className="text-end"><Button type="submit">Save profile</Button></div></Form></Card.Body></Card>
      <Card className="border-0 shadow-sm"><Card.Body className="p-4"><h2 className="h5"><LockKeyhole size={20} className="text-primary me-2" />Password & security</h2><p className="small text-secondary">Demo simulation only. This does not change your sign-in credentials.</p>{passwordError && <Alert variant="danger">{passwordError}</Alert>}{passwordMessage && <Alert variant="success" role="status">{passwordMessage}</Alert>}<Form noValidate onSubmit={changePassword}><Row>{[['next', 'New password'], ['confirm', 'Confirm new password']].map(([key, label]) => <Col sm={6} key={key}><Form.Group controlId={`profile-password-${key}`} className="mb-3"><Form.Label>{label}</Form.Label><Form.Control type="password" autoComplete="new-password" value={passwords[key]} onChange={event => setPasswords(previous => ({ ...previous, [key]: event.target.value }))} /></Form.Group></Col>)}</Row><div className="text-end"><Button variant="outline-primary" type="submit">Simulate password change</Button></div></Form></Card.Body></Card>
    </Col></Row>
  </>;
}
