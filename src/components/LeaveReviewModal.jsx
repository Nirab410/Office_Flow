import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal, Spinner } from 'react-bootstrap';
import { ApiError } from '../services/apiClient.js';
import { leaveApi } from '../services/leaveApi.js';

export default function LeaveReviewModal({ leave, decision, userId, onHide, onReviewed, onCheckList }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const approving = decision === 'approved';
  const action = approving ? 'Approve' : 'Reject';
  const mustCheckList = error?.outcomeUnknown || [404, 409].includes(error?.status);
  function close() {
    if (inFlight.current) return;
    if (mustCheckList) onCheckList(); else onHide();
  }
  async function save() {
    if (inFlight.current || mustCheckList) return;
    inFlight.current = true; setSaving(true); setError(null);
    try {
      const result = await leaveApi.reviewLeave(leave.id, decision, { expectedUserId: userId, expectedOwnerId: leave.employeeUserId });
      if (mounted.current) onReviewed(result);
    } catch (cause) {
      if (!mounted.current) return;
      setError(cause instanceof ApiError ? cause
        : Object.assign(new ApiError('The decision could not be confirmed. Please check the request list.'), { outcomeUnknown: true }));
    } finally { inFlight.current = false; if (mounted.current) setSaving(false); }
  }
  return <Modal show centered aria-labelledby="leave-review-heading" onHide={close} backdrop={saving ? 'static' : true} keyboard={!saving}>
    <Modal.Header closeButton={!saving}><Modal.Title id="leave-review-heading">{action} leave request</Modal.Title></Modal.Header>
    <Modal.Body>
      <p>{action} <strong>{leave.employeeName}</strong>’s {leave.type.toLowerCase()} request?</p>
      <p><time dateTime={leave.startDate}>{leave.startDate}</time> – <time dateTime={leave.endDate}>{leave.endDate}</time> · {leave.days} calendar day{leave.days === 1 ? '' : 's'}</p>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{leave.reason}</p>
      <p className="small text-secondary">{approving
        ? 'Approval counts this request against the employee’s leave allowance. Unpaid leave has no quota.'
        : 'Rejection leaves the employee’s leave allowance unchanged.'}</p>
      {error && <Alert variant="danger">
        <p>{error.outcomeUnknown ? 'We could not confirm whether the decision was saved. Check the request list before trying again.' : error.message}</p>
        {[...new Set(Object.values(error.fieldErrors))].map(message => <p key={message}>{message}</p>)}
        {mustCheckList && <Button size="sm" onClick={onCheckList}>Check request list</Button>}
        {error.status === 401 && <a href="/login" className="btn btn-primary btn-sm">Sign in again</a>}
      </Alert>}
    </Modal.Body>
    <Modal.Footer><Button variant="outline-secondary" disabled={saving} onClick={close}>{mustCheckList ? 'Close and refresh' : 'Cancel'}</Button>
      <Button variant={approving ? 'success' : 'danger'} disabled={saving || mustCheckList} onClick={save}>
        {saving ? <><Spinner size="sm" animation="border" aria-hidden="true" /> Saving decision...</> : 'Confirm ' + action.toLowerCase()}
      </Button>
    </Modal.Footer>
  </Modal>;
}
