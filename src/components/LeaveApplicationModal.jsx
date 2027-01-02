import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Col, Form, Modal, Row, Spinner } from 'react-bootstrap';
import { ApiError } from '../services/apiClient.js';
import { leaveApi } from '../services/leaveApi.js';
import { isCalendarDate, officeToday } from '../services/officeDate.js';

export default function LeaveApplicationModal({ userId, types, onHide, onSubmitted, onCheckList }) {
  const [form, setForm] = useState({ type: types[0] ?? '', startDate: '', endDate: '', reason: '' });
  const [fields, setFields] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const uncertain = error?.outcomeUnknown === true;
  function update(field, value) {
    setForm(previous => ({ ...previous, [field]: value }));
    setFields(previous => ({ ...previous, [field]: '' }));
  }
  function close() {
    if (inFlight.current) return;
    if (uncertain) onCheckList(); else onHide();
  }
  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || uncertain) return;
    const errors = {};
    if (!types.includes(form.type)) errors.type = 'Choose an available leave type.';
    const today = officeToday();
    for (const field of ['startDate', 'endDate']) {
      if (!isCalendarDate(form[field])) errors[field] = 'Enter a valid date.';
      else if (form[field] < today) errors[field] = 'Leave dates cannot be in the past.';
    }
    if (isCalendarDate(form.startDate) && isCalendarDate(form.endDate) && form.endDate < form.startDate) errors.endDate = 'End date cannot be before start date.';
    if (!form.reason.trim()) errors.reason = 'Reason is required.';
    else if (Array.from(form.reason.trim()).length > 5000) errors.reason = 'Use at most 5000 characters.';
    if (Object.keys(errors).length) { setFields(errors); return; }
    inFlight.current = true;
    setSaving(true); setError(null); setFields({});
    try {
      const leave = await leaveApi.submitLeave({ ...form, reason: form.reason.trim() }, { expectedUserId: userId });
      if (mounted.current) onSubmitted(leave);
    } catch (cause) {
      if (!mounted.current) return;
      const safe = cause instanceof ApiError ? cause
        : Object.assign(new ApiError('The application could not be confirmed. Check your request list.'), { outcomeUnknown: true });
      setError(safe);
      setFields(Object.fromEntries(Object.entries(safe.fieldErrors).filter(([field]) => Object.hasOwn(form, field))));
    } finally { inFlight.current = false; if (mounted.current) setSaving(false); }
  }
  const validRange = isCalendarDate(form.startDate) && isCalendarDate(form.endDate) && form.endDate >= form.startDate;
  const days = validRange ? (Date.parse(form.endDate + 'T00:00:00Z') - Date.parse(form.startDate + 'T00:00:00Z')) / 86_400_000 + 1 : null;

  return <Modal show centered aria-labelledby="leave-application-heading" onHide={close} backdrop={saving ? 'static' : true} keyboard={!saving}>
    <Form noValidate onSubmit={submit}>
      <Modal.Header closeButton={!saving}><Modal.Title id="leave-application-heading">Apply for leave</Modal.Title></Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger">
          <p>{uncertain ? 'We could not confirm whether this request was saved. Check your request list before submitting again.' : error.message}</p>
          {uncertain && <Button size="sm" onClick={onCheckList}>Check request list</Button>}
          {error.status === 401 && <a className="btn btn-primary btn-sm" href="/login">Sign in again</a>}
        </Alert>}
        <fieldset disabled={saving || uncertain}>
          <Form.Group controlId="apply-leave-type" className="mb-3"><Form.Label>Leave type</Form.Label>
            <Form.Select autoFocus value={form.type} isInvalid={Boolean(fields.type)} onChange={event => update('type', event.target.value)}>
              {types.map(type => <option key={type}>{type}</option>)}
            </Form.Select><Form.Control.Feedback type="invalid">{fields.type}</Form.Control.Feedback>
          </Form.Group>
          <Row className="g-3"><Col sm={6}><Form.Group controlId="apply-leave-start"><Form.Label>Start date</Form.Label>
            <Form.Control type="date" min={officeToday()} value={form.startDate} isInvalid={Boolean(fields.startDate)} onChange={event => update('startDate', event.target.value)} />
            <Form.Control.Feedback type="invalid">{fields.startDate}</Form.Control.Feedback>
          </Form.Group></Col><Col sm={6}><Form.Group controlId="apply-leave-end"><Form.Label>End date</Form.Label>
            <Form.Control type="date" min={isCalendarDate(form.startDate) && form.startDate > officeToday() ? form.startDate : officeToday()}
              value={form.endDate} isInvalid={Boolean(fields.endDate)} onChange={event => update('endDate', event.target.value)} />
            <Form.Control.Feedback type="invalid">{fields.endDate}</Form.Control.Feedback>
          </Form.Group></Col></Row>
          {days !== null && <p className="small text-secondary mt-2 mb-0">{days} calendar day{days === 1 ? '' : 's'}, including both dates and weekends.</p>}
          <Form.Group controlId="apply-leave-reason" className="mt-3"><Form.Label>Reason</Form.Label>
            <Form.Control as="textarea" rows={3} maxLength={10000} value={form.reason} isInvalid={Boolean(fields.reason)} onChange={event => update('reason', event.target.value)} />
            <Form.Control.Feedback type="invalid">{fields.reason}</Form.Control.Feedback>
          </Form.Group>
        </fieldset>
        <p className="small text-secondary mt-3 mb-0">Your request will be pending. Your balance changes after approval.</p>
      </Modal.Body>
      <Modal.Footer><Button variant="outline-secondary" disabled={saving} onClick={close}>{uncertain ? 'Close and refresh' : 'Cancel'}</Button>
        <Button type="submit" disabled={saving || uncertain || !types.length}>{saving ? <><Spinner animation="border" size="sm" aria-hidden="true" /> Submitting request...</> : 'Submit application'}</Button>
      </Modal.Footer>
    </Form>
  </Modal>;
}
