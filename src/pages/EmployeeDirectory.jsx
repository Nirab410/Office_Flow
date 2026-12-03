/**
 * EmployeeDirectory.jsx — Browse the team and track onboarding checklists.
 *
 * HR officers and administrators can search/filter employees and tick off each
 * new joiner's onboarding steps (persisted on the user record). Other roles get
 * an access notice.
 */
import { useState } from 'react';
import { Alert, Badge, Button, Card, Col, Form, Modal, ProgressBar, Row } from 'react-bootstrap';
import { Mail, Users } from 'lucide-react';

import { ROLE_LABELS, useAuth } from '../context/AuthContext.jsx';
import { demoUsers } from '../services/mockData.js';
import { useDemoState } from '../services/useDemoState.js';

/** Onboarding checklist steps as [key, label] pairs. */
const steps = [['paperwork', 'Paperwork completed'], ['equipment', 'Equipment assigned'], ['orientation', 'Orientation completed'], ['access', 'System access granted']];

/**
 * Render the employee directory.
 *
 * @returns {JSX.Element} Search/filter controls, employee cards and the onboarding modal.
 */
export default function EmployeeDirectory() {
  const { currentUser } = useAuth();
  const [users, setUsers] = useDemoState('users', demoUsers);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('All');
  const [selectedId, setSelectedId] = useState(null);
  // Only HR and administrators may view the directory and checklists.
  if (!['hr', 'admin'].includes(currentUser?.role)) return <Alert variant="warning">HR or administrator access required.</Alert>;
  const selected = users.find(user => user.id === selectedId);
  // Distinct department names (unassigned grouped under a friendly label).
  const departments = [...new Set(users.map(user => user.department || 'Not assigned'))].sort();
  // Combine the name/email search with the department filter.
  const visible = users.filter(user => (department === 'All' || (user.department || 'Not assigned') === department) && `${user.name} ${user.email}`.toLowerCase().includes(search.toLowerCase()));
  /**
   * Tick or untick one onboarding step for the selected employee.
   * @param {string} key - Step key.
   * @param {boolean} checked - New checked state.
   * @returns {void}
   */
  function toggleStep(key, checked) {
    setUsers(previous => previous.map(user => user.id === selectedId ? { ...user, onboarding: { ...user.onboarding, [key]: checked } } : user));
  }
  return <>
    <div className="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-4"><div><h1 className="h3 mb-1">Employee Directory</h1><p className="text-secondary mb-0">Connect with your team and guide every new joiner.</p></div><Badge bg="primary-subtle" text="primary" className="p-2"><Users size={16} className="me-2" />{users.length} people</Badge></div>
    <Card className="border-0 shadow-sm mb-4"><Card.Body><Row className="g-3"><Col md={8}><Form.Control aria-label="Search employees" placeholder="Search employees by name or email" value={search} onChange={event => setSearch(event.target.value)} /></Col><Col md={4}><Form.Select aria-label="Filter by department" value={department} onChange={event => setDepartment(event.target.value)}><option value="All">All departments</option>{departments.map(item => <option key={item}>{item}</option>)}</Form.Select></Col></Row></Card.Body></Card>
    <Row className="g-4">{visible.map(user => {
      const complete = steps.filter(([key]) => user.onboarding?.[key]).length;
      return <Col key={user.id} md={6} xl={4}><Card className="border-0 shadow-sm h-100"><Card.Body className="p-4"><div className="d-flex justify-content-between align-items-start mb-3"><div className="rounded-circle bg-primary-subtle text-primary p-3 fw-semibold" aria-hidden="true">{user.name.split(' ').map(part => part[0]).slice(0, 2).join('')}</div><Badge bg={user.active === false ? 'secondary' : 'success'}>{user.active === false ? 'Inactive' : 'Active'}</Badge></div><h2 className="h5 mb-1">{user.name}</h2><p className="text-secondary small mb-2">{ROLE_LABELS[user.role]} · {user.department || 'Not assigned'}</p><div className="d-flex align-items-center gap-2 small mb-4"><Mail size={15} className="text-secondary flex-shrink-0" /><a href={`mailto:${user.email}`} className="text-break text-decoration-none">{user.email}</a></div><div className="d-flex justify-content-between small mb-2"><span>Onboarding</span><span className="text-secondary">{complete} of {steps.length}</span></div><ProgressBar now={complete / steps.length * 100} aria-label={`Onboarding progress for ${user.name}`} style={{ height: 5 }} className="mb-3" /><Button variant="outline-primary" size="sm" onClick={() => setSelectedId(user.id)} aria-label={`Onboarding for ${user.name}`}>View checklist</Button></Card.Body></Card></Col>;
    })}</Row>{!visible.length && <Alert variant="light" className="text-center py-5">No employees match your filters.</Alert>}
    <Modal show={Boolean(selected)} onHide={() => setSelectedId(null)} centered><Modal.Header closeButton><Modal.Title>Onboarding checklist</Modal.Title></Modal.Header><Modal.Body><h2 className="h6">{selected?.name}</h2><p className="small text-secondary">Checklist updates are saved automatically.</p>{steps.map(([key, label]) => <Form.Check className="mb-3" key={key} id={`onboarding-${key}`} label={label} checked={Boolean(selected?.onboarding?.[key])} onChange={event => toggleStep(key, event.target.checked)} />)}</Modal.Body><Modal.Footer><Button onClick={() => setSelectedId(null)}>Done</Button></Modal.Footer></Modal>
  </>;
}
