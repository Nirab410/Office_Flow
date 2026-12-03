/**
 * ServiceRequests.jsx — Report office issues and track their resolution.
 *
 * Anyone can submit a request and follow its status; managers/HR/admins can
 * change status, assign an owner/technician, set priority and record resolution
 * notes. Employees see only their own requests.
 */
import { useMemo, useState } from 'react';
import { Filter, Headset, Plus, Search } from 'lucide-react';
import { Alert, Badge, Button, Card, Col, Form, Modal, Row, Spinner, Table } from 'react-bootstrap';
import { toast } from 'react-toastify';

import { useAuth } from '../context/AuthContext.jsx';
import { statusVariant } from '../services/badgeVariants.js';
import { demoUsers, initialServiceRequests } from '../services/mockData.js';
import { filterActiveUsers } from '../services/userFilters.js';
import { useDemoState } from '../services/useDemoState.js';
import { useSimulatedLoading } from '../services/useSimulatedLoading.js';

/** Blank service-request form. */
const emptyForm = { subject: '', category: 'Facilities', priority: 'Medium', description: '' };
/** Categories offered when submitting a request. */
const categories = ['Facilities', 'IT Support', 'Administration', 'Finance', 'Other'];
/** Allowed request statuses. */
const statuses = ['Open', 'In Progress', 'Resolved'];
/** Allowed priorities. */
const priorities = ['Low', 'Medium', 'High'];

/**
 * Render the service requests page.
 *
 * @returns {JSX.Element} Filters, the request table and the submit/manage modals.
 */
export default function ServiceRequests() {
  const { currentUser } = useAuth();
  // Managers, HR officers and admins may update status and assign owners.
  const canManage = ['manager', 'hr', 'admin'].includes(currentUser?.role);
  const [requests, setRequests] = useDemoState('service-requests', initialServiceRequests);
  const [users] = useDemoState('users', demoUsers);
  // Only active team members can be assigned as an owner/technician.
  const owners = filterActiveUsers(users);
  const [editingId, setEditingId] = useState(null);
  const [managementForm, setManagementForm] = useState({ ownerId: '', priority: 'Medium', resolutionNotes: '' });
  const [managementError, setManagementError] = useState('');
  const [filters, setFilters] = useState({ search: '', status: 'All', category: 'All' });
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  // Simulated short load so the page briefly shows its spinner.
  const isLoading = useSimulatedLoading();
  const [isSaving, setIsSaving] = useState(false);

  const visibleRequests = useMemo(() => {
    // Employees see only their own requests; staff see all of them.
    const source = currentUser?.role === 'employee' ? requests.filter(({ requestedById }) => requestedById === currentUser.id) : requests;
    const search = filters.search.toLowerCase().trim();
    // Search across subject/description/requester, then apply status/category filters.
    return source.filter((request) => (!search || `${request.subject} ${request.description} ${request.requestedBy}`.toLowerCase().includes(search)) && (filters.status === 'All' || request.status === filters.status) && (filters.category === 'All' || request.category === filters.category));
  }, [currentUser, filters, requests]);

  /**
   * Update one request-form field and clear its validation message.
   * @param {string} field - Field name.
   * @param {*} value - New value.
   * @returns {void}
   */
  const updateField = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '' }));
  };

  /**
   * Submit a new service request for the current user.
   * @param {Object} event - Form submit event.
   * @returns {Promise<void>}
   */
  const submitRequest = async (event) => {
    event.preventDefault();
    const nextErrors = {};
    if (!form.subject.trim()) nextErrors.subject = 'Subject is required.';
    if (!form.description.trim()) nextErrors.description = 'Description is required.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    setIsSaving(true);
    // Simulate a network round-trip before persisting to demo storage.
    await new Promise((resolve) => setTimeout(resolve, 300));
    setRequests((previous) => [...previous, { id: `request-${Date.now()}`, subject: form.subject.trim(), category: form.category, priority: form.priority, description: form.description.trim(), requestedBy: currentUser.name, requestedById: currentUser.id, createdAt: new Date().toISOString().slice(0, 10), status: 'Open' }]);
    setFilters({ search: '', status: 'All', category: 'All' });
    setIsSaving(false);
    setShowModal(false);
    setForm(emptyForm);
    setErrors({});
    toast.success('Service request submitted.');
  };

  /**
   * Change a request's status. Staff only.
   * @param {string} requestId - Request id.
   * @param {string} status - New status (must be one of `statuses`).
   * @returns {void}
   */
  const updateStatus = (requestId, status) => {
    if (!canManage || !statuses.includes(status)) return;
    setRequests((previous) => previous.map((request) => (request.id === requestId ? { ...request, status } : request)));
    toast.success('Service request updated.');
  };

  /**
   * Open the management modal for a request, seeded from its current values.
   * @param {Object} request - Request being managed.
   * @returns {void}
   */
  const openManagement = (request) => {
    if (!canManage) return;
    setEditingId(request.id);
    setManagementForm({ ownerId: request.ownerId ?? '', priority: request.priority, resolutionNotes: request.resolutionNotes ?? '' });
    setManagementError('');
  };

  /**
   * Persist owner/priority/resolution edits for the request being managed.
   * @param {Object} event - Form submit event.
   * @returns {void}
   */
  const saveManagement = (event) => {
    event.preventDefault();
    if (!canManage || !editingId) return;
    const owner = owners.find(({ id }) => id === managementForm.ownerId);
    // An owner is optional, but if supplied it must be an active member.
    if ((managementForm.ownerId && !owner) || !priorities.includes(managementForm.priority)) {
      setManagementError('Select an active team member and a valid priority.');
      return;
    }
    setRequests((previous) => previous.map((request) => request.id === editingId
      ? { ...request, ownerId: owner?.id ?? '', ownerName: owner?.name ?? '', priority: managementForm.priority, resolutionNotes: managementForm.resolutionNotes.trim() }
      : request));
    setEditingId(null);
    toast.success('Service request updated.');
  };

  if (isLoading) return <div className="d-flex align-items-center justify-content-center py-5 text-secondary"><Spinner animation="border" /><span className="ms-2">Loading service requests...</span></div>;

  return (
    <>
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4"><div><h1 className="h3 mb-1">Service Requests</h1><p className="text-secondary mb-0">Report office issues and follow their resolution.</p></div><Button onClick={() => setShowModal(true)}><Plus size={17} /> <span className="ms-1">New request</span></Button></div>
      <Card className="border-0 shadow-sm mb-4"><Card.Body><div className="d-flex align-items-center gap-2 mb-3"><Filter size={18} /><span className="fw-semibold">Filter requests</span></div><Row className="g-3"><Col md={6}><Form.Label className="small text-secondary">Search</Form.Label><div className="input-group"><span className="input-group-text bg-white"><Search size={16} /></span><Form.Control onChange={(event) => setFilters((previous) => ({ ...previous, search: event.target.value }))} placeholder="Search subject or requester" value={filters.search} /></div></Col><Col sm={6} md={3}><Form.Label className="small text-secondary">Status</Form.Label><Form.Select onChange={(event) => setFilters((previous) => ({ ...previous, status: event.target.value }))} value={filters.status}><option>All</option>{statuses.map((status) => <option key={status}>{status}</option>)}</Form.Select></Col><Col sm={6} md={3}><Form.Label className="small text-secondary">Category</Form.Label><Form.Select onChange={(event) => setFilters((previous) => ({ ...previous, category: event.target.value }))} value={filters.category}><option>All</option>{categories.map((category) => <option key={category}>{category}</option>)}</Form.Select></Col></Row></Card.Body></Card>
      <Card className="border-0 shadow-sm">
        <Card.Header className="d-flex justify-content-between bg-white border-0 p-4 pb-2"><div><h2 className="h5 mb-1">{canManage ? 'All service requests' : 'My service requests'}</h2><p className="text-secondary small mb-0">{visibleRequests.length} request{visibleRequests.length === 1 ? '' : 's'} shown</p></div><Headset className="text-secondary" size={20} /></Card.Header>
        <Card.Body className="p-0">{visibleRequests.length ? <div className="table-responsive">
          <Table className="mb-0 align-middle" hover>
            <thead className="table-light"><tr><th className="ps-4">Request</th><th>Requester</th><th>Owner / technician</th><th>Priority</th><th>Created</th><th>Status</th>{canManage && <th>Actions</th>}</tr></thead>
            <tbody>{visibleRequests.map((request) => <tr key={request.id}>
              <td className="ps-4"><div className="fw-semibold">{request.subject}</div><div className="text-secondary small">{request.category} · {request.description}</div>{request.resolutionNotes && <div className="small mt-2"><span className="fw-semibold">Resolution: </span><span>{request.resolutionNotes}</span></div>}</td>
              <td>{request.requestedBy}</td><td>{request.ownerName || 'Unassigned'}</td>
              <td><Badge bg={request.priority === 'High' ? 'danger' : request.priority === 'Medium' ? 'warning' : 'success'} text={request.priority === 'Medium' ? 'dark' : undefined}>{request.priority}</Badge></td>
              <td>{request.createdAt}</td>
              <td>{canManage ? <Form.Select aria-label={`Status for ${request.subject}`} onChange={(event) => updateStatus(request.id, event.target.value)} size="sm" value={request.status}>{statuses.map((status) => <option key={status}>{status}</option>)}</Form.Select> : <Badge bg={statusVariant(request.status)}>{request.status}</Badge>}</td>
              {canManage && <td><Button size="sm" variant="outline-primary" aria-label={`Manage ${request.subject}`} onClick={() => openManagement(request)}>Manage</Button></td>}
            </tr>)}</tbody>
          </Table>
        </div> : <Alert className="m-4" variant="light">No service requests match these filters.</Alert>}</Card.Body>
      </Card>

      <Modal centered onHide={() => setShowModal(false)} show={showModal}><Form noValidate onSubmit={submitRequest}><Modal.Header closeButton><Modal.Title>Submit service request</Modal.Title></Modal.Header><Modal.Body><Form.Group className="mb-3" controlId="request-subject"><Form.Label>Subject</Form.Label><Form.Control isInvalid={Boolean(errors.subject)} onChange={(event) => updateField('subject', event.target.value)} value={form.subject} /><Form.Control.Feedback type="invalid">{errors.subject}</Form.Control.Feedback></Form.Group><Row className="g-3"><Col sm={6}><Form.Group controlId="request-category"><Form.Label>Category</Form.Label><Form.Select onChange={(event) => updateField('category', event.target.value)} value={form.category}>{categories.map((category) => <option key={category}>{category}</option>)}</Form.Select></Form.Group></Col><Col sm={6}><Form.Group controlId="request-priority"><Form.Label>Priority</Form.Label><Form.Select onChange={(event) => updateField('priority', event.target.value)} value={form.priority}><option>Low</option><option>Medium</option><option>High</option></Form.Select></Form.Group></Col></Row><Form.Group className="mt-3" controlId="request-description"><Form.Label>Description</Form.Label><Form.Control as="textarea" isInvalid={Boolean(errors.description)} onChange={(event) => updateField('description', event.target.value)} rows={4} value={form.description} /><Form.Control.Feedback type="invalid">{errors.description}</Form.Control.Feedback></Form.Group></Modal.Body><Modal.Footer><Button onClick={() => setShowModal(false)} variant="outline-secondary">Cancel</Button><Button disabled={isSaving} type="submit">{isSaving ? <><Spinner animation="border" size="sm" /> <span className="ms-2">Submitting...</span></> : 'Submit request'}</Button></Modal.Footer></Form></Modal>
      <Modal centered show={Boolean(editingId) && canManage} onHide={() => setEditingId(null)}>
        <Form onSubmit={saveManagement}>
          <Modal.Header closeButton><Modal.Title>Manage service request</Modal.Title></Modal.Header>
          <Modal.Body>
            {managementError && <Alert variant="danger">{managementError}</Alert>}
            <Form.Group className="mb-3" controlId="request-owner"><Form.Label>Owner / technician</Form.Label><Form.Select value={managementForm.ownerId} onChange={(event) => setManagementForm((previous) => ({ ...previous, ownerId: event.target.value }))}><option value="">Unassigned</option>{owners.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</Form.Select></Form.Group>
            <Form.Group className="mb-3" controlId="management-priority"><Form.Label>Priority</Form.Label><Form.Select value={managementForm.priority} onChange={(event) => setManagementForm((previous) => ({ ...previous, priority: event.target.value }))}>{priorities.map((priority) => <option key={priority}>{priority}</option>)}</Form.Select></Form.Group>
            <Form.Group controlId="request-resolution"><Form.Label>Resolution notes</Form.Label><Form.Control as="textarea" rows={4} value={managementForm.resolutionNotes} onChange={(event) => setManagementForm((previous) => ({ ...previous, resolutionNotes: event.target.value }))} /></Form.Group>
          </Modal.Body>
          <Modal.Footer><Button variant="outline-secondary" onClick={() => setEditingId(null)}>Cancel</Button><Button type="submit">Save changes</Button></Modal.Footer>
        </Form>
      </Modal>
    </>
  );
}
