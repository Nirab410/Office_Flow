import { useState } from 'react';
import { Alert, Button, Col, Form, Modal, Row, Spinner } from 'react-bootstrap';
import { ApiError } from '../services/apiClient.js';
import { roomApi } from '../services/roomApi.js';
import { useAvailableRooms } from '../services/useRoomData.js';
import { isCalendarDate } from '../services/officeDate.js';
import { isBookingTime, officeDateTime } from '../services/roomTime.js';
import { RoomMutationError, useRoomMutation } from './RoomMutation.jsx';

export default function RoomBookingModal({ userId, onHide, onSaved, onCheckList }) {
  const picker = useAvailableRooms();
  const mutation = useRoomMutation({ onSaved, onCheckList, refreshStatuses: [404] });
  const [form, setForm] = useState({ roomId: '', date: '', startTime: '', endTime: '', purpose: '' });
  const [localFields, setLocalFields] = useState({});
  const fields = { ...mutation.error?.fieldErrors, ...localFields };
  function update(field, value) {
    setForm(previous => ({ ...previous, [field]: value }));
    setLocalFields(previous => ({ ...previous, [field]: '' })); mutation.clearError();
  }
  function submit(event) {
    event.preventDefault();
    if (mutation.saving || mutation.mustCheck) return;
    const errors = {}, current = officeDateTime();
    if (picker.loading || picker.error || !picker.rooms.some(room => room.id === Number(form.roomId) && room.status === 'available')) errors.roomId = 'Select an available room from the loaded list.';
    if (!isCalendarDate(form.date)) errors.date = 'Enter a valid date.';
    else if (form.date < current.date) errors.date = 'Booking date cannot be in the past.';
    if (!isBookingTime(form.startTime)) errors.startTime = 'Enter a valid start time.';
    else if (form.date === current.date && form.startTime <= current.time) errors.startTime = 'Start time must be in the future.';
    if (!isBookingTime(form.endTime)) errors.endTime = 'Enter a valid end time.';
    else if (isBookingTime(form.startTime) && form.endTime <= form.startTime) errors.endTime = 'End time must be after start time.';
    if (!form.purpose.trim()) errors.purpose = 'Meeting purpose is required.';
    else if (Array.from(form.purpose.trim()).length > 200) errors.purpose = 'Use at most 200 characters.';
    setLocalFields(errors);
    if (Object.keys(errors).length) return;
    mutation.run(() => roomApi.createBooking({ ...form, roomId: Number(form.roomId), purpose: form.purpose.trim() }, { expectedUserId: userId }));
  }
  function reloadRooms() { update('roomId', ''); picker.reload(); }
  return <Modal show centered aria-labelledby="room-booking-heading" onHide={() => mutation.close(onHide)} backdrop={mutation.saving ? 'static' : true} keyboard={!mutation.saving}>
    <Form noValidate onSubmit={submit}>
      <Modal.Header closeButton={!mutation.saving}><Modal.Title id="room-booking-heading">Book a room</Modal.Title></Modal.Header>
      <Modal.Body><RoomMutationError mutation={mutation} onCheckList={onCheckList} />
        <fieldset disabled={mutation.saving || mutation.mustCheck}>
          {picker.loading && <p role="status">Loading available rooms...</p>}
          {picker.error && <Alert variant="warning"><p>{picker.error instanceof ApiError ? picker.error.message : 'Available rooms could not be loaded.'}</p>
            {picker.error.status === 401 ? <a href="/login">Sign in again</a> : <Button size="sm" onClick={reloadRooms}>Retry available rooms</Button>}
          </Alert>}
          {!picker.loading && !picker.error && !picker.rooms.length && <Alert variant="info">No available rooms are configured. Ask a Manager or Administrator to add a room or update maintenance status.</Alert>}
          <Form.Group controlId="booking-room" className="mb-3"><Form.Label>Room</Form.Label>
            <Form.Select autoFocus value={form.roomId} disabled={picker.loading || Boolean(picker.error)} isInvalid={Boolean(fields.roomId)} onChange={event => update('roomId', event.target.value)}>
              <option value="">Select a room</option>{picker.rooms.map(room => <option key={room.id} value={room.id}>{room.name} · {room.capacity} people</option>)}
            </Form.Select><Form.Control.Feedback type="invalid">{fields.roomId}</Form.Control.Feedback>
          </Form.Group>
          <div className="d-flex gap-2 mb-3">{picker.hasMore && <Button size="sm" variant="link" onClick={picker.loadMore}>Load more available rooms</Button>}
            <Button size="sm" variant="link" disabled={picker.loading} onClick={reloadRooms}>Reload available rooms</Button></div>
          <Form.Group controlId="booking-date" className="mb-3"><Form.Label>Date</Form.Label>
            <Form.Control type="date" min={officeDateTime().date} value={form.date} isInvalid={Boolean(fields.date)} onChange={event => update('date', event.target.value)} />
            <Form.Control.Feedback type="invalid">{fields.date}</Form.Control.Feedback>
          </Form.Group>
          <Row className="g-3"><Col sm={6}><Form.Group controlId="booking-start"><Form.Label>Start time</Form.Label>
            <Form.Control type="time" step="60" value={form.startTime} isInvalid={Boolean(fields.startTime)} onChange={event => update('startTime', event.target.value)} />
            <Form.Control.Feedback type="invalid">{fields.startTime}</Form.Control.Feedback>
          </Form.Group></Col><Col sm={6}><Form.Group controlId="booking-end"><Form.Label>End time</Form.Label>
            <Form.Control type="time" step="60" value={form.endTime} isInvalid={Boolean(fields.endTime)} onChange={event => update('endTime', event.target.value)} />
            <Form.Control.Feedback type="invalid">{fields.endTime}</Form.Control.Feedback>
          </Form.Group></Col></Row>
          <Form.Group controlId="booking-purpose" className="mt-3"><Form.Label>Purpose</Form.Label>
            <Form.Control maxLength={400} value={form.purpose} isInvalid={Boolean(fields.purpose)} onChange={event => update('purpose', event.target.value)} />
            <Form.Control.Feedback type="invalid">{fields.purpose}</Form.Control.Feedback>
          </Form.Group>
          <p className="small text-secondary mt-3 mb-0">Times use Asia/Dhaka. Room availability and overlapping reservations are checked again when you book.</p>
        </fieldset>
      </Modal.Body><Modal.Footer><Button variant="outline-secondary" disabled={mutation.saving} onClick={() => mutation.close(onHide)}>{mutation.mustCheck ? 'Close and refresh' : 'Cancel'}</Button>
        <Button type="submit" disabled={mutation.saving || mutation.mustCheck || picker.loading || Boolean(picker.error) || !picker.rooms.length}>{mutation.saving ? <><Spinner animation="border" size="sm" aria-hidden="true" /> Booking...</> : 'Confirm booking'}</Button>
      </Modal.Footer>
    </Form>
  </Modal>;
}
