/**
 * UserManagement.jsx — Admin-only user roster and account management.
 *
 * Administrators can add users, edit name/email/department/role, and
 * activate/deactivate accounts (except their own). Email addresses are unique.
 */
import { useState } from 'react';
import { Alert, Badge, Button, Card, Col, Form, Modal, Row, Table } from 'react-bootstrap';
import { Plus, Users } from 'lucide-react';

import { ROLE_LABELS, useAuth } from '../context/AuthContext.jsx';
import { demoUsers } from '../services/mockData.js';
import { useDemoState } from '../services/useDemoState.js';

/** Blank user form. */
const blankUser = { name: '', email: '', department: '', role: 'employee' };

/**
 * Render the user management page.
 *
 * @returns {JSX.Element} Summary cards, the users table and the add/edit modal.
 */
export default function UserManagement() {
  const { currentUser } = useAuth();
  const [users, setUsers] = useDemoState('users', demoUsers);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  if (currentUser?.role !== 'admin') return <Alert variant="warning">Administrator access required.</Alert>;

  /**
   * Validate and persist a user (create or update).
   * @param {Object} event - Form submit event.
   * @returns {void}
   */
  function save(event) {
    event.preventDefault();
    if (!form.name.trim() || !form.department.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setError('Enter a name, valid email address, and department.');
      return;
    }
    // Emails must be unique across the roster (case-insensitive).
    if (users.some(user => user.id !== form.id && user.email.toLowerCase() === form.email.trim().toLowerCase())) {
      setError('A user with this email address already exists.');
      return;
    }
    const details = { name: form.name.trim(), email: form.email.trim().toLowerCase(), department: form.department.trim(), role: form.role };
    setUsers(previous => form.id ? previous.map(user => user.id === form.id ? { ...user, ...details } : user) : [...previous, { ...details, id: `user-${crypto.randomUUID()}`, active: true }]);
    setForm(null);
  }

  const visible = users.filter(user => `${user.name} ${user.email} ${user.department ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  return <>
    <div className="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-4"><div><h1 className="h3 mb-1">User Management</h1><p className="text-secondary mb-0">Manage people, roles, and account access.</p></div><Button onClick={() => { setForm({ ...blankUser }); setError(''); }}><Plus size={17} className="me-1" />Add user</Button></div>
    <Row className="g-3 mb-4">{[['Total users', users.length], ['Active accounts', users.filter(user => user.active !== false).length], ['Administrators', users.filter(user => user.role === 'admin').length]].map(([label, value]) => <Col sm={4} key={label}><Card className="border-0 shadow-sm h-100"><Card.Body><Users size={20} className="text-primary mb-2" /><div className="text-secondary small">{label}</div><div className="h3 mb-0">{value}</div></Card.Body></Card></Col>)}</Row>
    <Card className="border-0 shadow-sm"><Card.Body><Form.Control aria-label="Search users" placeholder="Search by name, email, or department" value={search} onChange={event => setSearch(event.target.value)} className="mb-3" /><div className="table-responsive"><Table hover className="align-middle mb-0"><thead className="table-light"><tr><th>User</th><th>Department</th><th>Role</th><th>Status</th><th className="text-end">Actions</th></tr></thead><tbody>{visible.map(user => <tr key={user.id}><td><div className="fw-semibold">{user.name}</div><div className="small text-secondary">{user.email}</div></td><td>{user.department || 'Not assigned'}</td><td>{ROLE_LABELS[user.role]}</td><td><Badge bg={user.active === false ? 'secondary' : 'success'}>{user.active === false ? 'Inactive' : 'Active'}</Badge></td><td><div className="d-flex justify-content-end gap-2"><Button size="sm" variant="outline-primary" aria-label={`Edit ${user.name}`} onClick={() => { setForm({ ...user, department: user.department ?? '' }); setError(''); }}>Edit</Button><Button size="sm" variant={user.active === false ? 'outline-success' : 'outline-secondary'} disabled={user.id === currentUser.id} aria-label={`${user.active === false ? 'Activate' : 'Deactivate'} ${user.name}`} onClick={() => setUsers(previous => previous.map(item => item.id === user.id ? { ...item, active: item.active === false } : item))}>{user.active === false ? 'Activate' : 'Deactivate'}</Button></div></td></tr>)}</tbody></Table></div>{!visible.length && <p className="text-secondary text-center py-4 mb-0">No users match your search.</p>}</Card.Body></Card>
    <Modal show={Boolean(form)} onHide={() => setForm(null)} centered><Form noValidate onSubmit={save}><Modal.Header closeButton><Modal.Title>{form?.id ? 'Edit user' : 'Add user'}</Modal.Title></Modal.Header><Modal.Body>{error && <Alert variant="danger" role="alert">{error}</Alert>}{[['name', 'Full name', 'text'], ['email', 'Email address', 'email'], ['department', 'Department', 'text']].map(([key, label, type]) => <Form.Group key={key} controlId={`user-${key}`} className="mb-3"><Form.Label>{label}</Form.Label><Form.Control type={type} value={form?.[key] ?? ''} onChange={event => setForm(previous => ({ ...previous, [key]: event.target.value }))} required maxLength={120} /></Form.Group>)}<Form.Group controlId="user-role"><Form.Label>Role</Form.Label><Form.Select value={form?.role ?? 'employee'} onChange={event => setForm(previous => ({ ...previous, role: event.target.value }))}>{Object.entries(ROLE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Form.Select></Form.Group><p className="text-secondary small mt-3 mb-0">Demo accounts use the shared demo password demo123. No new password is stored.</p></Modal.Body><Modal.Footer><Button variant="light" onClick={() => setForm(null)}>Cancel</Button><Button type="submit">Save user</Button></Modal.Footer></Form></Modal>
  </>;
}
