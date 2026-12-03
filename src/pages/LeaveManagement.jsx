/**
 * LeaveManagement.jsx — Apply for leave and review team requests.
 *
 * Derives per-type balances from approved records, validates new applications
 * against overlaps and yearly quotas, and lets managers/HR/admins approve or
 * reject requests they did not submit themselves. Employees see only their own.
 */
import { useMemo, useState } from 'react';
import { CalendarDays, Check, Plus, X } from 'lucide-react';
import { Alert, Badge, Button, Card, Col, Form, Modal, ProgressBar, Row, Spinner, Table } from 'react-bootstrap';
import { toast } from 'react-toastify';

import { useAuth } from '../context/AuthContext.jsx';
import { statusVariant } from '../services/badgeVariants.js';
import { approvedDays, daysInYear } from '../services/leaveBalances.js';
import { calculateInclusiveDays, getTodayISO, initialLeaves } from '../services/mockData.js';
import { defaultSettings } from '../services/useOfficeData.js';
import { useDemoState } from '../services/useDemoState.js';
import { useSimulatedLoading } from '../services/useSimulatedLoading.js';

/** Blank leave-application form. */
const emptyForm = { type: 'Annual Leave', startDate: '', endDate: '', reason: '' };
/** Leave types offered in the application form (order drives the balances grid). */
const leaveTypes = ['Annual Leave', 'Sick Leave', 'Casual Leave', 'Unpaid Leave'];
/** Maps each quota-eligible leave type to its settings key (Unpaid has no quota). */
const quotaKeys = { 'Annual Leave': 'annualLeave', 'Sick Leave': 'sickLeave', 'Casual Leave': 'casualLeave' };

/**
 * Render the leave management page.
 *
 * @returns {JSX.Element} Balance cards, the request table and the application modal.
 */
export default function LeaveManagement() {
  const { currentUser } = useAuth();
  // Managers, HR officers and admins may approve or reject requests.
  const canReview = ['manager', 'hr', 'admin'].includes(currentUser?.role);
  const [leaves, setLeaves] = useDemoState('leaves', initialLeaves);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  // Simulated short load so the page briefly shows its spinner.
  const isLoading = useSimulatedLoading(currentUser?.role);
  const [isSaving, setIsSaving] = useState(false);

  // Employees only see their own requests; reviewers see all of them.
  const visibleLeaves = useMemo(() => (
    currentUser?.role === 'employee'
      ? leaves.filter((leave) => leave.employeeId === currentUser.id)
      : leaves
  ), [currentUser, leaves]);

  const [settings] = useDemoState('settings', defaultSettings);
  const year = Number(getTodayISO().slice(0, 4));
  // One balance card per leave type; Unpaid Leave has no quota (null total).
  const balances = leaveTypes.map((label, index) => ({
    label,
    total: label === 'Unpaid Leave' ? null : (settings[quotaKeys[label]] ?? defaultSettings[quotaKeys[label]]),
    used: approvedDays(leaves, currentUser?.id, label, year),
    tone: ['primary', 'danger', 'warning', 'secondary'][index],
  }));

  /**
   * Update one form field and clear its validation message.
   * @param {string} field - Field name.
   * @param {*} value - New value.
   * @returns {void}
   */
  const updateField = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '' }));
  };

  /**
   * Check a leave request for overlaps and quota breaches.
   *
   * @param {{ id?: string, employeeId: string, type: string, startDate: string, endDate: string }} request
   *   The request being validated.
   * @param {Array<Object>} [source=leaves] - Ledger to validate against.
   * @returns {string} An error message, or '' when the request is acceptable.
   */
  const requestError = (request, source = leaves) => {
    // Reject requests overlapping any pending/approved leave (excluding itself).
    if (source.some((leave) => leave.id !== request.id && leave.employeeId === request.employeeId
      && ['Pending', 'Approved'].includes(leave.status) && leave.startDate <= request.endDate && leave.endDate >= request.startDate)) {
      return 'This request overlaps an existing pending or approved leave.';
    }
    // Quotas only apply to the paid leave types.
    const quotaKey = quotaKeys[request.type];
    if (quotaKey) {
      const quota = settings[quotaKey] ?? defaultSettings[quotaKey];
      // A request can span a year boundary; validate the quota in each year.
      for (let requestYear = Number(request.startDate.slice(0, 4)); requestYear <= Number(request.endDate.slice(0, 4)); requestYear += 1) {
        // Existing approved days plus this request must stay within the quota.
        if (approvedDays(source.filter(({ id }) => id !== request.id), request.employeeId, request.type, requestYear) + daysInYear(request, requestYear) > quota) {
          return `Request exceeds the available ${request.type.toLowerCase()} balance for ${requestYear}.`;
        }
      }
    }
    return '';
  };

  /**
   * Validate the leave-application form (dates, reason, overlap and quota).
   * @returns {Object} Map of field → error message (empty when valid).
   */
  const validate = () => {
    const nextErrors = {};
    if (!form.startDate) nextErrors.startDate = 'Start date is required.';
    else if (form.startDate < getTodayISO()) nextErrors.startDate = 'Start date cannot be in the past.';
    if (!form.endDate) nextErrors.endDate = 'End date is required.';
    else if (form.endDate < getTodayISO()) nextErrors.endDate = 'End date cannot be in the past.';
    if (form.startDate && form.endDate && form.endDate < form.startDate) nextErrors.endDate = 'End date cannot be before start date.';
    if (!form.reason.trim()) nextErrors.reason = 'Reason is required.';
    if (!nextErrors.startDate && !nextErrors.endDate) {
      const message = requestError({ ...form, employeeId: currentUser.id });
      if (message) nextErrors.endDate = message;
    }
    return nextErrors;
  };

  /**
   * Submit a new leave application for the current user.
   * @param {Object} event - Form submit event.
   * @returns {Promise<void>}
   */
  const submitApplication = async (event) => {
    event.preventDefault();
    const nextErrors = validate();
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    setIsSaving(true);
    // Simulate a network round-trip before persisting to demo storage.
    await new Promise((resolve) => setTimeout(resolve, 300));
    setLeaves((previous) => [...previous, {
      id: `leave-${Date.now()}`,
      employeeId: currentUser.id,
      employeeName: currentUser.name,
      type: form.type,
      startDate: form.startDate,
      endDate: form.endDate,
      days: calculateInclusiveDays(form.startDate, form.endDate),
      reason: form.reason.trim(),
      status: 'Pending',
    }]);
    setIsSaving(false);
    setShowModal(false);
    setForm(emptyForm);
    setErrors({});
    toast.success('Leave application submitted.');
  };

  /**
   * Approve or reject a pending request. Reviewers cannot action their own;
   * approvals re-run the overlap/quota check against the latest ledger.
   * @param {string} leaveId - Leave id.
   * @param {'Approved'|'Rejected'} status - Decision.
   * @returns {void}
   */
  const updateStatus = (leaveId, status) => {
    const target = leaves.find(({ id }) => id === leaveId);
    if (!canReview || !target || target.employeeId === currentUser?.id || target.status !== 'Pending' || !['Approved', 'Rejected'].includes(status)) return;
    const message = status === 'Approved' ? requestError(target) : '';
    if (message) { toast.error(message); return; }
    setLeaves((previous) => previous.map((leave) => (leave.id === leaveId && leave.status === 'Pending' && leave.employeeId !== currentUser.id && (status !== 'Approved' || !requestError(leave, previous)) ? { ...leave, status } : leave)));
    toast.success(`Leave request ${status.toLowerCase()}.`);
  };

  if (isLoading) {
    return <div className="d-flex align-items-center justify-content-center py-5 text-secondary"><Spinner animation="border" /><span className="ms-2">Loading leave management...</span></div>;
  }

  return (
    <>
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4"><div><h1 className="h3 mb-1">Leave Management</h1><p className="text-secondary mb-0">Plan time away and keep leave approvals moving.</p></div><Button onClick={() => setShowModal(true)}><Plus size={17} /> <span className="ms-1">Apply for leave</span></Button></div>

      <Row className="g-3 mb-4">{balances.map((balance) => <Col key={balance.label} md={6} xl={3}><Card className="h-100 border-0 shadow-sm"><Card.Body><div className="d-flex justify-content-between"><div><div className="text-secondary small">{balance.label}</div><div className="h4 mt-2 mb-1">{balance.total === null ? 'Unlimited' : Math.max(0, balance.total - balance.used)} <span className="fs-6 fw-normal text-secondary">remaining</span></div></div><CalendarDays className={`text-${balance.tone}`} size={21} /></div>{balance.total !== null && <ProgressBar className="mt-3" now={balance.total > 0 ? Math.min(100, (balance.used / balance.total) * 100) : 0} variant={balance.tone} />}<div className="d-flex justify-content-between mt-2 text-secondary small"><span>{balance.used} used</span><span>{balance.total === null ? 'No quota' : `${balance.total} total`}</span></div></Card.Body></Card></Col>)}</Row>

      <Card className="border-0 shadow-sm"><Card.Header className="bg-white border-0 p-4 pb-2"><h2 className="h5 mb-1">{canReview ? 'Leave requests' : 'My leave requests'}</h2><p className="text-secondary small mb-0">{canReview ? 'Review requests submitted by employees.' : 'Track the status of your applications.'}</p></Card.Header><Card.Body className="p-0">{visibleLeaves.length ? <div className="table-responsive"><Table className="mb-0 align-middle" hover><thead className="table-light"><tr><th className="ps-4">Employee</th><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Status</th>{canReview && <th className="pe-4 text-end">Action</th>}</tr></thead><tbody>{visibleLeaves.map((leave) => <tr key={leave.id}><td className="ps-4 fw-semibold">{leave.employeeName}</td><td>{leave.type}</td><td>{leave.startDate} <span className="text-secondary">to</span> {leave.endDate}</td><td>{leave.days}</td><td className="text-secondary">{leave.reason}</td><td><Badge bg={statusVariant(leave.status)} text={leave.status === 'Pending' ? 'dark' : undefined}>{leave.status}</Badge></td>{canReview && <td className="pe-4 text-end">{leave.status === 'Pending' && leave.employeeId !== currentUser?.id ? <div className="d-flex justify-content-end gap-2"><Button aria-label={`Approve ${leave.employeeName}`} onClick={() => updateStatus(leave.id, 'Approved')} size="sm" variant="outline-success"><Check size={15} /></Button><Button aria-label={`Reject ${leave.employeeName}`} onClick={() => updateStatus(leave.id, 'Rejected')} size="sm" variant="outline-danger"><X size={15} /></Button></div> : <span className="text-secondary small">{leave.status === 'Pending' ? 'Awaiting another reviewer' : 'Reviewed'}</span>}</td>}</tr>)}</tbody></Table></div> : <Alert className="m-4" variant="light">No leave requests found.</Alert>}</Card.Body></Card>

      <Modal centered onHide={() => setShowModal(false)} show={showModal}><Form noValidate onSubmit={submitApplication}><Modal.Header closeButton><Modal.Title>Apply for leave</Modal.Title></Modal.Header><Modal.Body><Form.Group className="mb-3" controlId="leave-type"><Form.Label>Leave type</Form.Label><Form.Select onChange={(event) => updateField('type', event.target.value)} value={form.type}>{leaveTypes.map((type) => <option key={type}>{type}</option>)}</Form.Select></Form.Group><Row className="g-3"><Col sm={6}><Form.Group controlId="leave-start"><Form.Label>Start date</Form.Label><Form.Control isInvalid={Boolean(errors.startDate)} min={getTodayISO()} onChange={(event) => updateField('startDate', event.target.value)} type="date" value={form.startDate} /><Form.Control.Feedback type="invalid">{errors.startDate}</Form.Control.Feedback></Form.Group></Col><Col sm={6}><Form.Group controlId="leave-end"><Form.Label>End date</Form.Label><Form.Control isInvalid={Boolean(errors.endDate)} min={form.startDate || getTodayISO()} onChange={(event) => updateField('endDate', event.target.value)} type="date" value={form.endDate} /><Form.Control.Feedback type="invalid">{errors.endDate}</Form.Control.Feedback></Form.Group></Col></Row><Form.Group className="mt-3" controlId="leave-reason"><Form.Label>Reason</Form.Label><Form.Control as="textarea" isInvalid={Boolean(errors.reason)} onChange={(event) => updateField('reason', event.target.value)} rows={3} value={form.reason} /><Form.Control.Feedback type="invalid">{errors.reason}</Form.Control.Feedback></Form.Group></Modal.Body><Modal.Footer><Button onClick={() => setShowModal(false)} variant="outline-secondary">Cancel</Button><Button disabled={isSaving} type="submit">{isSaving ? <><Spinner animation="border" size="sm" /> <span className="ms-2">Submitting...</span></> : 'Submit application'}</Button></Modal.Footer></Form></Modal>
    </>
  );
}
