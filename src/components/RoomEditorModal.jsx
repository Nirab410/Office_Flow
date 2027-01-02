import { useEffect, useState } from 'react';
import { Alert, Button, Form, Modal, Spinner } from 'react-bootstrap';
import { ApiError } from '../services/apiClient.js';
import { roomApi, ROOM_STATUS_LABELS } from '../services/roomApi.js';
import { RoomMutationError, useRoomMutation } from './RoomMutation.jsx';

function RoomEditorForm({ initialRoom, userId, onHide, onSaved, onCheckList }) {
  const [form, setForm] = useState(() => ({ name: initialRoom?.name ?? '', location: initialRoom?.location ?? '',
    capacity: initialRoom ? String(initialRoom.capacity) : '', amenities: initialRoom?.amenities ?? '', status: initialRoom ? initialRoom.status ?? '' : 'available' }));
  const [localFields, setLocalFields] = useState({});
  const mutation = useRoomMutation({ onSaved, onCheckList, refreshStatuses: [404] });
  const fields = { ...mutation.error?.fieldErrors, ...localFields };
  function update(field, value) { setForm(previous => ({ ...previous, [field]: value })); setLocalFields(previous => ({ ...previous, [field]: '' })); mutation.clearError(); }
  function submit(event) {
    event.preventDefault();
    if (mutation.saving || mutation.mustCheck) return;
    const errors = {};
    for (const [field, max] of [['name', 100], ['location', 200], ['amenities', 5000]]) {
      if ((field !== 'amenities' && !form[field].trim()) || Array.from(form[field].trim()).length > max) errors[field] = 'Enter ' + field + ' of at most ' + max + ' characters.';
    }
    const capacity = Number(form.capacity);
    if (!/^[1-9]\d{0,9}$/.test(form.capacity) || !Number.isInteger(capacity) || capacity > 2147483647) errors.capacity = 'Capacity must be a positive whole number up to 2147483647.';
    if (!Object.hasOwn(ROOM_STATUS_LABELS, form.status)) errors.status = 'Choose Available or Maintenance.';
    setLocalFields(errors); if (Object.keys(errors).length) return;
    const input = { ...form, capacity, name: form.name.trim(), location: form.location.trim(), amenities: form.amenities.trim() };
    mutation.run(() => initialRoom ? roomApi.updateRoom(initialRoom.id, input, { expectedUserId: userId }) : roomApi.createRoom(input, { expectedUserId: userId }));
  }
  return <Modal show centered aria-labelledby="room-editor-heading" onHide={() => mutation.close(onHide)} backdrop={mutation.saving ? 'static' : true} keyboard={!mutation.saving}>
    <Form noValidate onSubmit={submit}><Modal.Header closeButton={!mutation.saving}><Modal.Title id="room-editor-heading">{initialRoom ? 'Edit room' : 'Add room'}</Modal.Title></Modal.Header>
      <Modal.Body><RoomMutationError mutation={mutation} onCheckList={onCheckList} /><fieldset disabled={mutation.saving || mutation.mustCheck}>
        { [['name', 'Room name', 'text'], ['location', 'Location', 'text'], ['capacity', 'Capacity', 'number']].map(([field, label, type]) =>
          <Form.Group key={field} controlId={'room-editor-' + field} className="mb-3"><Form.Label>{label}</Form.Label>
            <Form.Control autoFocus={field === 'name'} type={type} min={field === 'capacity' ? 1 : undefined} max={field === 'capacity' ? 2147483647 : undefined}
              maxLength={field === 'name' ? 200 : field === 'location' ? 400 : undefined} value={form[field]} isInvalid={Boolean(fields[field])} onChange={event => update(field, event.target.value)} />
            <Form.Control.Feedback type="invalid">{fields[field]}</Form.Control.Feedback>
          </Form.Group>)}
        <Form.Group controlId="room-editor-amenities" className="mb-3"><Form.Label>Amenities</Form.Label>
          <Form.Control as="textarea" rows={2} maxLength={10000} value={form.amenities} isInvalid={Boolean(fields.amenities)} onChange={event => update('amenities', event.target.value)} />
          <Form.Control.Feedback type="invalid">{fields.amenities}</Form.Control.Feedback>
        </Form.Group>
        <Form.Group controlId="room-editor-status"><Form.Label>Room status</Form.Label>
          <Form.Select value={form.status} isInvalid={Boolean(fields.status)} onChange={event => update('status', event.target.value)}>
            <option value="">Choose status</option>{Object.entries(ROOM_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Form.Select><Form.Control.Feedback type="invalid">{fields.status}</Form.Control.Feedback>
        </Form.Group><p className="small text-secondary mt-3 mb-0">Maintenance prevents new bookings. Existing reservations are retained.</p>
      </fieldset></Modal.Body>
      <Modal.Footer><Button variant="outline-secondary" disabled={mutation.saving} onClick={() => mutation.close(onHide)}>{mutation.mustCheck ? 'Close and refresh' : 'Cancel'}</Button>
        <Button type="submit" disabled={mutation.saving || mutation.mustCheck}>{mutation.saving ? <><Spinner size="sm" animation="border" aria-hidden="true" /> Saving room...</> : 'Save room'}</Button>
      </Modal.Footer>
    </Form>
  </Modal>;
}

export default function RoomEditorModal({ roomId = null, ...props }) {
  const [retry, setRetry] = useState(0), [result, setResult] = useState(null);
  useEffect(() => {
    if (roomId === null) return;
    let active = true; const controller = new AbortController();
    roomApi.getRoom(roomId, { signal: controller.signal }).then(room => { if (active) setResult({ room, roomId, retry }); })
      .catch(error => { if (active && error?.name !== 'AbortError') setResult({ error, roomId, retry }); });
    return () => { active = false; controller.abort(); };
  }, [roomId, retry]);
  const current = result?.roomId === roomId && result.retry === retry ? result : null;
  if (roomId === null || current?.room) return <RoomEditorForm key={String(roomId) + ':' + retry} initialRoom={current?.room} {...props} />;
  return <Modal show centered aria-labelledby="room-editor-loading-heading" onHide={props.onHide}>
    <Modal.Header closeButton><Modal.Title id="room-editor-loading-heading">Edit room</Modal.Title></Modal.Header>
    <Modal.Body>{!current ? <p role="status">Loading room...</p> : <Alert variant="danger"><p>{current.error instanceof ApiError ? current.error.message : 'The room could not be loaded.'}</p>
      {current.error.status === 401 ? <a href="/login">Sign in again</a> : current.error.status === 404 ? <Button onClick={props.onCheckList}>Refresh rooms and reservations</Button>
        : <Button onClick={() => setRetry(value => value + 1)}>Retry room</Button>}</Alert>}</Modal.Body>
    <Modal.Footer><Button variant="outline-secondary" onClick={props.onHide}>Cancel</Button></Modal.Footer>
  </Modal>;
}
