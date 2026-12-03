/**
 * MeetingRooms.jsx — Browse room availability and book meeting rooms.
 *
 * Admins/managers can add and edit rooms (including maintenance status); any
 * signed-in user can book an available room. Bookings are validated for past
 * dates, time order and overlap, and can be cancelled by their owner or by a
 * manager/admin. Upcoming and past reservations are shown separately.
 */
import { useMemo, useState } from 'react';
import { CalendarDays, Clock3, MapPin, Plus, UsersRound } from 'lucide-react';
import { Alert, Badge, Button, Card, Col, Form, Modal, Row, Spinner, Table } from 'react-bootstrap';
import { toast } from 'react-toastify';

import { useAuth } from '../context/AuthContext.jsx';
import { getTodayISO, initialBookings, initialRooms } from '../services/mockData.js';
import { useDemoState } from '../services/useDemoState.js';
import { useSimulatedLoading } from '../services/useSimulatedLoading.js';

/** Blank booking form. */
const emptyForm = { roomId: '', date: '', startTime: '', endTime: '', purpose: '' };

/**
 * Render the meeting-room page.
 *
 * @returns {JSX.Element} Room cards, the reservations table and the room/booking modals.
 */
export default function MeetingRooms() {
  const { currentUser } = useAuth();
  const [rooms, setRooms] = useDemoState('rooms', initialRooms);
  // Only admins and managers may add/edit rooms.
  const canManage = ['admin', 'manager'].includes(currentUser?.role);
  const [roomForm, setRoomForm] = useState(null);
  const [roomError, setRoomError] = useState('');
  const [period, setPeriod] = useState('Upcoming');
  const [bookings, setBookings] = useDemoState('bookings', initialBookings);
  const [filter, setFilter] = useState('All');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  // Simulated short load so the page briefly shows its spinner.
  const isLoading = useSimulatedLoading();
  const [isSaving, setIsSaving] = useState(false);

  const filteredRooms = useMemo(() => rooms.filter((room) => filter === 'All' || room.status === filter), [filter, rooms]);

  const now = new Date();
  // Compare bookings as local `YYYY-MM-DDTHH:mm` strings against "now".
  const localNow = `${getTodayISO()}T${now.toTimeString().slice(0, 5)}`;
  // Split into upcoming vs past by end time, then order chronologically.
  const visibleBookings = [...bookings].filter((booking) => period === 'Past'
    ? `${booking.date}T${booking.endTime}` < localNow : `${booking.date}T${booking.endTime}` >= localNow)
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));

  /**
   * Open the room editor, prefilled when a room is supplied.
   * @param {Object|null} [room=null] - Room to edit, or null to add a new one.
   * @returns {void}
   */
  const openRoom = (room = null) => {
    if (!canManage) return;
    setRoomError('');
    setRoomForm(room ? { ...room } : { name: '', location: '', capacity: '', amenities: '', status: 'Available' });
  };

  /**
   * Validate and persist the room editor (add or update).
   * @param {Object} event - Form submit event.
   * @returns {void}
   */
  const saveRoom = (event) => {
    event.preventDefault();
    if (!canManage || !roomForm) return;
    if (!roomForm.name.trim() || !roomForm.location.trim()) return setRoomError('Room name and location are required.');
    const capacity = Number(roomForm.capacity);
    // Capacity must be a positive whole number.
    if (!Number.isInteger(capacity) || capacity < 1) return setRoomError('Capacity must be a positive integer.');
    if (!['Available', 'Maintenance'].includes(roomForm.status)) return setRoomError('Select a valid room status.');
    // Room names must be unique (case-insensitive), ignoring the room being edited.
    if (rooms.some((room) => room.id !== roomForm.id && room.name.toLowerCase() === roomForm.name.trim().toLowerCase())) return setRoomError('A room with this name already exists.');
    const saved = { ...roomForm, id: roomForm.id ?? crypto.randomUUID(), name: roomForm.name.trim(), location: roomForm.location.trim(), amenities: roomForm.amenities.trim(), capacity };
    setRooms((previous) => roomForm.id ? previous.map((room) => room.id === saved.id ? saved : room) : [...previous, saved]);
    setRoomForm(null);
    toast.success('Room saved. Existing reservations are retained when maintenance is enabled.');
  };

  /**
   * Update one booking-form field and clear its messages.
   * @param {string} field - Field name.
   * @param {*} value - New value.
   * @returns {void}
   */
  const updateField = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '', form: '' }));
  };

  /**
   * Validate the booking form.
   * @returns {Object} Map of field → error message (empty when valid).
   */
  const validate = () => {
    const nextErrors = {};
    if (!form.roomId) nextErrors.roomId = 'Select a room.';
    else if (!rooms.some((room) => room.id === form.roomId && room.status === 'Available')) nextErrors.roomId = 'This room is not available for booking.';
    if (!form.date) nextErrors.date = 'Date is required.';
    else if (form.date < getTodayISO()) nextErrors.date = 'Booking date cannot be in the past.';
    if (!form.startTime) nextErrors.startTime = 'Start time is required.';
    else if (form.date === getTodayISO() && form.startTime <= new Date().toTimeString().slice(0, 5)) nextErrors.startTime = 'Start time must be in the future.';
    if (!form.endTime) nextErrors.endTime = 'End time is required.';
    else if (form.startTime && form.endTime <= form.startTime) nextErrors.endTime = 'End time must be after start time.';
    if (!form.purpose.trim()) nextErrors.purpose = 'Meeting purpose is required.';
    // Half-open interval overlap check: [start, end) vs [start, end).
    const conflict = bookings.some((booking) => booking.roomId === form.roomId && booking.date === form.date && form.startTime < booking.endTime && form.endTime > booking.startTime);
    if (conflict) nextErrors.form = 'This room is already booked for the selected time.';
    return nextErrors;
  };

  /**
   * Create a booking for the current user after validation.
   * @param {Object} event - Form submit event.
   * @returns {Promise<void>}
   */
  const handleBook = async (event) => {
    event.preventDefault();
    const nextErrors = validate();
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    if (!currentUser || isSaving) return;
    setIsSaving(true);
    const room = rooms.find(({ id }) => id === form.roomId);
    setBookings((previous) => [...previous, { id: crypto.randomUUID(), roomId: room.id, roomName: room.name, bookedById: currentUser.id, bookedBy: currentUser.name, ...form, purpose: form.purpose.trim(), createdAt: new Date().toISOString() }]);
    setIsSaving(false);
    setShowModal(false);
    setForm(emptyForm);
    setErrors({});
    toast.success('Meeting room booked.');
  };

  /**
   * Cancel a booking when the viewer is allowed to.
   * @param {string} bookingId - Booking id.
   * @returns {void}
   */
  const cancelBooking = (bookingId) => {
    const target = bookings.find((booking) => booking.id === bookingId);
    if (!target || !canCancel(target)) return;
    setBookings((previous) => previous.filter(({ id }) => id !== bookingId));
    toast.success('Booking cancelled.');
  };

  /**
   * Whether the viewer may cancel a booking: its owner, or a manager/admin.
   * @param {{ bookedById: string }} booking - Booking record.
   * @returns {boolean} True when cancellation is permitted.
   */
  const canCancel = (booking) => booking.bookedById === currentUser?.id || ['manager', 'admin'].includes(currentUser?.role);

  if (isLoading) return <div className="d-flex align-items-center justify-content-center py-5 text-secondary"><Spinner animation="border" /><span className="ms-2">Loading meeting rooms...</span></div>;

  return (
    <>
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4"><div><h1 className="h3 mb-1">Meeting Room Booking</h1><p className="text-secondary mb-0">Find a suitable room and reserve it for your meeting.</p></div><div className="d-flex flex-wrap gap-2">{canManage && <Button variant="outline-primary" onClick={() => openRoom()}>Add room</Button>}<Button onClick={() => setShowModal(true)}><Plus size={17} /> <span className="ms-1">Book a room</span></Button></div></div>
      <div className="d-flex align-items-center gap-2 mb-3"><Form.Label className="mb-0 text-secondary small">Show</Form.Label><Form.Select aria-label="Room availability filter" className="w-auto" onChange={(event) => setFilter(event.target.value)} size="sm" value={filter}><option>All</option><option>Available</option><option>Maintenance</option></Form.Select></div>
      <Row className="g-3 mb-4">{filteredRooms.map((room) => <Col key={room.id} md={6} xl={3}><Card className="h-100 border-0 shadow-sm"><Card.Body><div className="d-flex justify-content-between gap-2"><h2 className="h5">{room.name}</h2><Badge bg={room.status === 'Available' ? 'success' : 'secondary'}>{room.status}</Badge></div><div className="text-secondary small mb-3"><div><MapPin size={14} className="me-1" />{room.location}</div><div className="mt-1"><UsersRound size={14} className="me-1" />Up to {room.capacity} people</div></div><p className="small text-secondary mb-0">{room.amenities}</p>{canManage && <Button className="mt-3" size="sm" variant="outline-secondary" aria-label={`Edit ${room.name}`} onClick={() => openRoom(room)}>Edit room</Button>}</Card.Body></Card></Col>)}</Row>
      <Card className="border-0 shadow-sm"><Card.Header className="bg-white border-0 p-4 pb-2"><div className="d-flex flex-wrap justify-content-between align-items-center gap-2"><h2 className="h5 mb-1">{period} reservations</h2><Form.Select className="w-auto" size="sm" aria-label="Reservation period" value={period} onChange={(event) => setPeriod(event.target.value)}><option>Upcoming</option><option>Past</option></Form.Select></div><p className="text-secondary small mb-0">Your team&apos;s scheduled room bookings</p></Card.Header><Card.Body className="p-0">{visibleBookings.length ? <div className="table-responsive"><Table className="mb-0 align-middle" hover><thead className="table-light"><tr><th className="ps-4">Room</th><th>Date</th><th>Time</th><th>Booked by</th><th>Purpose</th><th className="pe-4 text-end">Action</th></tr></thead><tbody>{visibleBookings.map((booking) => <tr key={booking.id}><td className="ps-4 fw-semibold">{rooms.find((room) => room.id === booking.roomId)?.name ?? booking.roomName}</td><td><CalendarDays size={14} className="me-1 text-secondary" />{booking.date}</td><td><Clock3 size={14} className="me-1 text-secondary" />{booking.startTime}–{booking.endTime}</td><td>{booking.bookedBy}</td><td className="text-secondary">{booking.purpose}</td><td className="pe-4 text-end">{canCancel(booking) && <Button onClick={() => cancelBooking(booking.id)} size="sm" variant="outline-danger">Cancel</Button>}</td></tr>)}</tbody></Table></div> : <Alert className="m-4" variant="light">No {period.toLowerCase()} bookings.</Alert>}</Card.Body></Card>

      <Modal centered show={canManage && Boolean(roomForm)} onHide={() => setRoomForm(null)}><Form noValidate onSubmit={saveRoom}>
        <Modal.Header closeButton><Modal.Title>{roomForm?.id ? 'Edit room' : 'Add room'}</Modal.Title></Modal.Header>
        <Modal.Body>{roomError && <Alert variant="danger" role="alert">{roomError}</Alert>}
          {[['name', 'Room name', 'text'], ['location', 'Location', 'text'], ['capacity', 'Capacity', 'number'], ['amenities', 'Amenities', 'text']].map(([key, label, type]) => <Form.Group controlId={`room-${key}`} className="mb-3" key={key}><Form.Label>{label}</Form.Label><Form.Control type={type} min={type === 'number' ? 1 : undefined} step={type === 'number' ? 1 : undefined} value={roomForm?.[key] ?? ''} onChange={(event) => setRoomForm((previous) => ({ ...previous, [key]: event.target.value }))} /></Form.Group>)}
          <Form.Group controlId="room-status"><Form.Label>Room status</Form.Label><Form.Select value={roomForm?.status ?? 'Available'} onChange={(event) => setRoomForm((previous) => ({ ...previous, status: event.target.value }))}><option>Available</option><option>Maintenance</option></Form.Select><Form.Text>Maintenance blocks new bookings; existing reservations remain visible.</Form.Text></Form.Group>
        </Modal.Body><Modal.Footer><Button variant="outline-secondary" onClick={() => setRoomForm(null)}>Cancel</Button><Button type="submit">Save room</Button></Modal.Footer>
      </Form></Modal>
      <Modal centered onHide={() => setShowModal(false)} show={showModal}><Form noValidate onSubmit={handleBook}><Modal.Header closeButton><Modal.Title>Book a meeting room</Modal.Title></Modal.Header><Modal.Body>{errors.form && <Alert variant="danger">{errors.form}</Alert>}<Form.Group className="mb-3" controlId="booking-room"><Form.Label>Room</Form.Label><Form.Select isInvalid={Boolean(errors.roomId)} onChange={(event) => updateField('roomId', event.target.value)} value={form.roomId}><option value="">Select available room</option>{rooms.filter(({ status }) => status === 'Available').map((room) => <option key={room.id} value={room.id}>{room.name} — {room.capacity} people</option>)}</Form.Select><Form.Control.Feedback type="invalid">{errors.roomId}</Form.Control.Feedback></Form.Group><Form.Group className="mb-3" controlId="booking-date"><Form.Label>Date</Form.Label><Form.Control isInvalid={Boolean(errors.date)} min={getTodayISO()} onChange={(event) => updateField('date', event.target.value)} type="date" value={form.date} /><Form.Control.Feedback type="invalid">{errors.date}</Form.Control.Feedback></Form.Group><Row className="g-3"><Col sm={6}><Form.Group controlId="booking-start"><Form.Label>Start time</Form.Label><Form.Control isInvalid={Boolean(errors.startTime)} onChange={(event) => updateField('startTime', event.target.value)} type="time" value={form.startTime} /><Form.Control.Feedback type="invalid">{errors.startTime}</Form.Control.Feedback></Form.Group></Col><Col sm={6}><Form.Group controlId="booking-end"><Form.Label>End time</Form.Label><Form.Control isInvalid={Boolean(errors.endTime)} onChange={(event) => updateField('endTime', event.target.value)} type="time" value={form.endTime} /><Form.Control.Feedback type="invalid">{errors.endTime}</Form.Control.Feedback></Form.Group></Col></Row><Form.Group className="mt-3" controlId="booking-purpose"><Form.Label>Purpose</Form.Label><Form.Control isInvalid={Boolean(errors.purpose)} onChange={(event) => updateField('purpose', event.target.value)} placeholder="e.g. Weekly planning" value={form.purpose} /><Form.Control.Feedback type="invalid">{errors.purpose}</Form.Control.Feedback></Form.Group></Modal.Body><Modal.Footer><Button onClick={() => setShowModal(false)} variant="outline-secondary">Cancel</Button><Button disabled={isSaving} type="submit">{isSaving ? <><Spinner animation="border" size="sm" /> <span className="ms-2">Booking...</span></> : 'Confirm booking'}</Button></Modal.Footer></Form></Modal>
    </>
  );
}
