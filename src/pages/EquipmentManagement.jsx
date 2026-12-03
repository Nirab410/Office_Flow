/**
 * EquipmentManagement.jsx — Inventory overview and borrowing workflow.
 *
 * Anyone can request available equipment; managers/admins review requests,
 * consume stock on approval and restore it on return, and manage inventory
 * (with guards so outstanding loans can never be erased). Employees see only
 * their own requests.
 */
import { useMemo, useState } from 'react';
import { CalendarRange, Headphones, Laptop, Package, Plus, Projector, Video } from 'lucide-react';
import { Alert, Badge, Button, Card, Col, Form, Modal, Row, Spinner, Table } from 'react-bootstrap';
import { toast } from 'react-toastify';

import { useAuth } from '../context/AuthContext.jsx';
import { statusVariant } from '../services/badgeVariants.js';
import { getTodayISO, initialEquipment, initialEquipmentRequests } from '../services/mockData.js';
import { useDemoState } from '../services/useDemoState.js';
import { useSimulatedLoading } from '../services/useSimulatedLoading.js';

/** Blank equipment-request form. */
const emptyForm = { equipmentId: '', quantity: 1, startDate: '', endDate: '', purpose: '' };
/** Category → lucide icon used on inventory cards. */
const categoryIcons = { Laptop, Presentation: Projector, Audio: Headphones, Video };

/**
 * Icon for an equipment category, falling back to a generic package icon.
 * @param {{ category: string }} props
 * @returns {JSX.Element} The category icon.
 */
function EquipmentIcon({ category }) {
  const Icon = categoryIcons[category] ?? Package;
  return <Icon size={20} />;
}

/**
 * Render the equipment management page.
 *
 * @returns {JSX.Element} Inventory cards, the requests table and the stock/request modals.
 */
export default function EquipmentManagement() {
  const { currentUser } = useAuth();
  // Managers and admins may review requests and edit stock.
  const canReview = ['manager', 'admin'].includes(currentUser?.role);
  // Everyone except employees may see requesters beyond themselves.
  const canViewAll = currentUser?.role !== 'employee';
  const [equipment, setEquipment] = useDemoState('equipment', initialEquipment);
  const [requests, setRequests] = useDemoState('equipment-requests', initialEquipmentRequests);
  const [stockForm, setStockForm] = useState(null);
  const [stockError, setStockError] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  // Simulated short load so the page briefly shows its spinner.
  const isLoading = useSimulatedLoading();
  const [isSaving, setIsSaving] = useState(false);

  // Distinct categories for the inventory filter.
  const categories = [...new Set(equipment.map(({ category }) => category))];
  // Employees see only their own requests; reviewers/managers see all.
  const visibleRequests = useMemo(() => (currentUser?.role === 'employee' ? requests.filter(({ requestedById }) => requestedById === currentUser.id) : requests), [currentUser, requests]);
  // Apply the category filter to the inventory cards.
  const visibleEquipment = equipment.filter((item) => categoryFilter === 'All' || item.category === categoryFilter);

  /**
   * Open the inventory editor, prefilled when editing an existing item.
   * @param {Object} [item] - Equipment record to edit; defaults to a blank item.
   * @returns {void}
   */
  const openStock = (item = { name: '', category: 'Laptop', condition: 'Good', total: 0, available: 0 }) => {
    if (!canReview) return;
    setStockForm({ ...item });
    setStockError('');
  };

  /**
   * Validate and persist inventory changes (add or update).
   * @param {Object} event - Form submit event.
   * @returns {void}
   */
  const saveStock = (event) => {
    event.preventDefault();
    if (!canReview || !stockForm) return;
    const total = Number(stockForm.total);
    const available = Number(stockForm.available);
    const existing = equipment.find(({ id }) => id === stockForm.id);
    const approvedLoans = requests.filter((request) => request.equipmentId === stockForm.id && request.status === 'Approved').reduce((sum, request) => sum + request.quantity, 0);
    // Outstanding units are the greater of (total - available) and approved
    // loans, so editing stock can never silently erase borrowed equipment.
    const outstanding = Math.max(existing ? existing.total - existing.available : 0, approvedLoans);
    let error = '';
    if (!stockForm.name.trim() || !stockForm.category.trim() || !stockForm.condition.trim()) error = 'Name, category and condition are required.';
    else if ([stockForm.total, stockForm.available].some((value) => String(value).trim() === '') || !Number.isSafeInteger(total) || !Number.isSafeInteger(available) || total < 0 || available < 0) error = 'Stock must contain non-negative whole numbers.';
    else if (available > total) error = 'Available stock cannot exceed total stock.';
    else if (existing && total - available !== outstanding) error = `Stock must preserve ${outstanding} outstanding loans.`;
    else if (!existing && total !== available) error = 'New equipment must have all stock available.';
    if (error) { setStockError(error); return; }
    const item = { ...stockForm, id: existing?.id ?? `equipment-${crypto.randomUUID()}`, name: stockForm.name.trim(), category: stockForm.category.trim(), condition: stockForm.condition.trim(), total, available };
    setEquipment((previous) => existing ? previous.map((entry) => entry.id === item.id ? item : entry) : [...previous, item]);
    setStockForm(null);
    toast.success('Equipment saved.');
  };

  /**
   * Update one request-form field and clear its messages.
   * @param {string} field - Field name.
   * @param {*} value - New value.
   * @returns {void}
   */
  const updateField = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '', form: '' }));
  };

  /**
   * Validate the equipment-request form.
   * @returns {Object} Map of field -> error message (empty when valid).
   */
  const validate = () => {
    const nextErrors = {};
    const item = equipment.find(({ id }) => id === form.equipmentId);
    if (!form.equipmentId) nextErrors.equipmentId = 'Select equipment.';
    if (!Number.isSafeInteger(Number(form.quantity)) || Number(form.quantity) < 1) nextErrors.quantity = 'Quantity must be a positive integer.';
    else if (item && Number(form.quantity) > item.available) nextErrors.quantity = `Only ${item.available} units are currently available.`;
    if (!form.startDate) nextErrors.startDate = 'Start date is required.';
    else if (form.startDate < getTodayISO()) nextErrors.startDate = 'Start date cannot be in the past.';
    if (!form.endDate) nextErrors.endDate = 'End date is required.';
    else if (form.endDate < getTodayISO()) nextErrors.endDate = 'End date cannot be in the past.';
    if (form.startDate && form.endDate && form.endDate < form.startDate) nextErrors.endDate = 'End date cannot be before start date.';
    if (!form.purpose.trim()) nextErrors.purpose = 'Purpose is required.';
    return nextErrors;
  };

  /**
   * Submit a new equipment request for the current user.
   * @param {Object} event - Form submit event.
   * @returns {Promise<void>}
   */
  const submitRequest = async (event) => {
    event.preventDefault();
    const nextErrors = validate();
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    setIsSaving(true);
    // Simulate a network round-trip before persisting to demo storage.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const item = equipment.find(({ id }) => id === form.equipmentId);
    setRequests((previous) => [...previous, { id: `equipment-request-${Date.now()}`, equipmentId: item.id, equipmentName: item.name, requestedById: currentUser.id, requestedBy: currentUser.name, quantity: Number(form.quantity), startDate: form.startDate, endDate: form.endDate, purpose: form.purpose.trim(), status: 'Pending' }]);
    setIsSaving(false);
    setShowModal(false);
    setForm(emptyForm);
    setErrors({});
    toast.success('Equipment request submitted.');
  };

  /**
   * Advance a request through approve/reject/return, keeping stock in sync.
   *
   * Approval consumes stock (blocked if availability dropped below the request);
   * returning restores it exactly once. Reviewers cannot approve their own.
   *
   * @param {string} requestId - Request id.
   * @param {'Approved'|'Rejected'|'Returned'} status - Target state.
   * @returns {void}
   */
  const updateStatus = (requestId, status) => {
    const request = requests.find(({ id }) => id === requestId);
    // Approved requests may be returned; pending ones may be approved/rejected.
    const expectedStatus = status === 'Returned' ? 'Approved' : 'Pending';
    if (!canReview || !request || request.status !== expectedStatus || !['Approved', 'Rejected', 'Returned'].includes(status)) return;
    // Reviewers cannot action their own request.
    if (status !== 'Returned' && request.requestedById === currentUser.id) return;
    if (status === 'Returned') {
      // Returning restores the borrowed units to stock exactly once.
      setEquipment((previous) => previous.map((item) => item.id === request.equipmentId ? { ...item, available: item.available + request.quantity } : item));
    }
    if (status === 'Approved') {
      const item = equipment.find(({ id }) => id === request.equipmentId);
      // Block approval when another approval already consumed the stock.
      if (!item || request.quantity > item.available) {
        setErrors((previous) => ({ ...previous, form: `Only ${item?.available ?? 0} units are currently available.` }));
        return;
      }
      setEquipment((previous) => previous.map((item) => item.id === request.equipmentId ? { ...item, available: item.available - request.quantity } : item));
    }
    setErrors((previous) => ({ ...previous, form: '' }));
    setRequests((previous) => previous.map((request) => (request.id === requestId ? { ...request, status } : request)));
    toast.success(`Equipment request ${status.toLowerCase()}.`);
  };

  if (isLoading) return <div className="d-flex align-items-center justify-content-center py-5 text-secondary"><Spinner animation="border" /><span className="ms-2">Loading equipment...</span></div>;

  return (
    <>
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4"><div><h1 className="h3 mb-1">Equipment Management</h1><p className="text-secondary mb-0">Check availability and request office equipment.</p></div><div className="d-flex gap-2">{canReview && <Button variant="outline-primary" onClick={() => openStock()}>Add equipment</Button>}<Button onClick={() => setShowModal(true)}><Plus size={17} /> <span className="ms-1">Request equipment</span></Button></div></div>
      {errors.form && <Alert variant="danger">{errors.form}</Alert>}
      <div className="d-flex align-items-center gap-2 mb-3"><Form.Label className="mb-0 text-secondary small">Category</Form.Label><Form.Select aria-label="Equipment category filter" className="w-auto" onChange={(event) => setCategoryFilter(event.target.value)} size="sm" value={categoryFilter}><option>All</option>{categories.map((category) => <option key={category}>{category}</option>)}</Form.Select></div>
      <Row className="g-3 mb-4">{visibleEquipment.map((item) => <Col key={item.id} md={6} xl={3}><Card className="h-100 border-0 shadow-sm"><Card.Body><div className="d-flex justify-content-between"><div className="rounded bg-primary-subtle p-2 text-primary"><EquipmentIcon category={item.category} /></div><Badge bg={item.available ? 'success' : 'secondary'}>{item.available ? `${item.available} available` : 'Unavailable'}</Badge></div><h2 className="h6 mt-3 mb-1">{item.name}</h2><div className="text-secondary small">{item.category} · {item.condition}</div><div className="mt-3 small text-secondary">{item.total - item.available} in use of {item.total}</div>{canReview && <Button className="mt-3" size="sm" variant="outline-primary" aria-label={`Edit ${item.name}`} onClick={() => openStock(item)}>Edit stock</Button>}</Card.Body></Card></Col>)}</Row>
      <Card className="border-0 shadow-sm"><Card.Header className="bg-white border-0 p-4 pb-2"><h2 className="h5 mb-1">{canViewAll ? 'Equipment requests' : 'My equipment requests'}</h2><p className="text-secondary small mb-0">{canViewAll ? 'View team borrowing requests.' : 'Track the requests you submitted.'}</p></Card.Header><Card.Body className="p-0">{visibleRequests.length ? <div className="table-responsive"><Table className="mb-0 align-middle" hover><thead className="table-light"><tr><th className="ps-4">Equipment</th><th>Requested by</th><th>Dates</th><th>Qty</th><th>Status</th><th className="pe-4 text-end">Action</th></tr></thead><tbody>{visibleRequests.map((request) => <tr key={request.id}><td className="ps-4"><div className="fw-semibold">{request.equipmentName}</div><div className="text-secondary small">{request.purpose}</div></td><td>{request.requestedBy}</td><td><CalendarRange size={14} className="me-1 text-secondary" />{request.startDate}–{request.endDate}</td><td>{request.quantity}</td><td><Badge className={request.status === 'Pending' ? 'text-dark' : undefined} bg={statusVariant(request.status)}>{request.status}</Badge></td><td className="pe-4 text-end">{canReview && request.requestedById !== currentUser.id && request.status === 'Pending' ? <div className="d-flex justify-content-end gap-2"><Button onClick={() => updateStatus(request.id, 'Approved')} size="sm" variant="outline-success">Approve</Button><Button onClick={() => updateStatus(request.id, 'Rejected')} size="sm" variant="outline-danger">Reject</Button></div> : canReview && request.status === 'Approved' ? <Button onClick={() => updateStatus(request.id, 'Returned')} size="sm" variant="outline-primary">Return</Button> : <span className="text-secondary small">{request.status === 'Pending' ? 'Awaiting review' : 'Reviewed'}</span>}</td></tr>)}</tbody></Table></div> : <Alert className="m-4" variant="light">No equipment requests found.</Alert>}</Card.Body></Card>

      <Modal centered show={Boolean(stockForm) && canReview} onHide={() => setStockForm(null)}>
        <Form noValidate onSubmit={saveStock}>
          <Modal.Header closeButton><Modal.Title>{stockForm?.id ? 'Edit equipment' : 'Add equipment'}</Modal.Title></Modal.Header>
          <Modal.Body>
            {stockError && <Alert variant="danger">{stockError}</Alert>}
            {stockForm && [['name', 'Equipment name'], ['category', 'Category'], ['condition', 'Condition'], ['total', 'Total stock'], ['available', 'Available stock']].map(([field, label]) => <Form.Group className="mb-3" controlId={`stock-${field}`} key={field}>
              <Form.Label>{label}</Form.Label>
              <Form.Control type={['total', 'available'].includes(field) ? 'number' : 'text'} min={0} step={1} value={stockForm[field]} onChange={(event) => { setStockForm((previous) => ({ ...previous, [field]: event.target.value })); setStockError(''); }} />
            </Form.Group>)}
          </Modal.Body>
          <Modal.Footer><Button variant="outline-secondary" onClick={() => setStockForm(null)}>Cancel</Button><Button type="submit">Save equipment</Button></Modal.Footer>
        </Form>
      </Modal>
      <Modal centered onHide={() => setShowModal(false)} show={showModal}><Form noValidate onSubmit={submitRequest}><Modal.Header closeButton><Modal.Title>Request equipment</Modal.Title></Modal.Header><Modal.Body><Form.Group className="mb-3" controlId="equipment-item"><Form.Label>Equipment</Form.Label><Form.Select isInvalid={Boolean(errors.equipmentId)} onChange={(event) => updateField('equipmentId', event.target.value)} value={form.equipmentId}><option value="">Select equipment</option>{equipment.filter(({ available }) => available > 0).map((item) => <option key={item.id} value={item.id}>{item.name} — {item.available} available</option>)}</Form.Select><Form.Control.Feedback type="invalid">{errors.equipmentId}</Form.Control.Feedback></Form.Group><Form.Group className="mb-3" controlId="equipment-quantity"><Form.Label>Quantity</Form.Label><Form.Control isInvalid={Boolean(errors.quantity)} min="1" onChange={(event) => updateField('quantity', event.target.value)} type="number" value={form.quantity} /><Form.Control.Feedback type="invalid">{errors.quantity}</Form.Control.Feedback></Form.Group><Row className="g-3"><Col sm={6}><Form.Group controlId="equipment-start"><Form.Label>Start date</Form.Label><Form.Control isInvalid={Boolean(errors.startDate)} min={getTodayISO()} onChange={(event) => updateField('startDate', event.target.value)} type="date" value={form.startDate} /><Form.Control.Feedback type="invalid">{errors.startDate}</Form.Control.Feedback></Form.Group></Col><Col sm={6}><Form.Group controlId="equipment-end"><Form.Label>End date</Form.Label><Form.Control isInvalid={Boolean(errors.endDate)} min={form.startDate || getTodayISO()} onChange={(event) => updateField('endDate', event.target.value)} type="date" value={form.endDate} /><Form.Control.Feedback type="invalid">{errors.endDate}</Form.Control.Feedback></Form.Group></Col></Row><Form.Group className="mt-3" controlId="equipment-purpose"><Form.Label>Purpose</Form.Label><Form.Control isInvalid={Boolean(errors.purpose)} onChange={(event) => updateField('purpose', event.target.value)} placeholder="What will it be used for?" value={form.purpose} /><Form.Control.Feedback type="invalid">{errors.purpose}</Form.Control.Feedback></Form.Group></Modal.Body><Modal.Footer><Button onClick={() => setShowModal(false)} variant="outline-secondary">Cancel</Button><Button disabled={isSaving} type="submit">{isSaving ? <><Spinner animation="border" size="sm" /> <span className="ms-2">Submitting...</span></> : 'Submit request'}</Button></Modal.Footer></Form></Modal>
    </>
  );
}
