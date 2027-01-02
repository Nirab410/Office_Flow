/** Real room catalog, shared reservations and permission-checked server mutations. */
import { useEffect, useRef, useState } from 'react';
import { CalendarDays, MapPin, Plus, RefreshCw, UsersRound } from 'lucide-react';
import { Alert, Badge, Button, Card, Col, Form, Row, Spinner, Table } from 'react-bootstrap';
import { toast } from 'react-toastify';
import { useAuth } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { BOOKING_STATUS_LABELS, ROOM_STATUS_LABELS } from '../services/roomApi.js';
import { useRoomPage } from '../services/useRoomData.js';
import { statusVariant } from '../services/badgeVariants.js';
import RoomBookingModal from '../components/RoomBookingModal.jsx';
import RoomEditorModal from '../components/RoomEditorModal.jsx';
import CancelRoomBookingModal from '../components/CancelRoomBookingModal.jsx';

function ReadError({ error, retry, label }) {
  return <Alert variant="danger"><p>{error instanceof ApiError ? error.message : 'Room information could not be loaded. Please try again.'}</p>
    {error?.status === 401 ? <a href="/login" className="btn btn-primary">Sign in again</a> : <Button size="sm" onClick={retry}>{label}</Button>}
  </Alert>;
}
function PageButtons({ page, label }) {
  return <div className="d-flex justify-content-between align-items-center gap-2 mt-3">
    <Button variant="outline-secondary" disabled={page.loading || Boolean(page.error) || page.pageNumber === 1} onClick={page.previousPage}>Previous {label} page</Button>
    <span className="small text-secondary">{label === 'rooms' ? 'Rooms' : 'Reservations'} page {page.pageNumber}</span>
    <Button variant="outline-secondary" disabled={page.loading || Boolean(page.error) || !page.pagination?.hasMore} onClick={page.nextPage}>Next {label} page</Button>
  </div>;
}
function RoomWorkspace({ user }) {
  const catalog = useRoomPage('rooms'), schedule = useRoomPage('bookings');
  const [dialog, setDialog] = useState(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const manages = ['manager', 'admin'].includes(user.role);
  const roomFields = catalog.error instanceof ApiError ? catalog.error.fieldErrors : {};
  const bookingFields = schedule.error instanceof ApiError ? schedule.error.fieldErrors : {};
  const roomOptions = Object.values(Object.fromEntries([...catalog.knownRooms, ...schedule.knownRooms].map(room => [room.id, room])))
    .sort((a, b) => a.name.localeCompare(b.name));
  function checkData() { if (mounted.current) { setDialog(null); catalog.reload(); schedule.reload(); } }
  function checkBooking() { if (mounted.current) { setDialog(null); catalog.reload(); schedule.resetFilters(); } }
  function checkRoom() { if (mounted.current) { setDialog(null); catalog.resetFilters(); schedule.reload(); } }
  function booked() { if (mounted.current) { checkBooking(); toast.success('Meeting room booked.'); } }
  function roomSaved() { if (mounted.current) { checkRoom(); toast.success('Room saved. Existing reservations are retained.'); } }
  function cancelled() { if (mounted.current) { checkData(); toast.success('Booking cancelled.'); } }
  const periodName = { upcoming: 'Upcoming', past: 'Past', all: 'All' }[schedule.query.period];

  return <>
    <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
      <div><h1 className="h3 mb-1">Meeting Room Booking</h1><p className="text-secondary mb-0">Find a room and reserve a meeting time in Asia/Dhaka.</p></div>
      <div className="d-flex flex-wrap gap-2"><Button variant="outline-primary" disabled={catalog.loading || schedule.loading} onClick={checkData}>
        <RefreshCw size={17} aria-hidden="true" /> <span className="ms-1">Refresh rooms and reservations</span></Button>
        {manages && <Button variant="outline-primary" onClick={() => setDialog({ kind: 'room', roomId: null })}>Add room</Button>}
        <Button onClick={() => setDialog({ kind: 'book' })}><Plus size={17} aria-hidden="true" /> <span className="ms-1">Book a room</span></Button>
      </div>
    </div>
    <section aria-labelledby="room-catalog-heading" className="mb-4">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3"><div><h2 id="room-catalog-heading" className="h5 mb-1">Meeting rooms</h2>
        <p className="small text-secondary mb-0">Availability reflects maintenance status. Booking checks whether your time slot is free.</p></div>
        <Form.Group controlId="room-availability-filter"><Form.Label className="small">Room availability filter</Form.Label>
          <Form.Select value={catalog.query.status} isInvalid={Boolean(roomFields.status)} onChange={event => catalog.updateFilter('status', event.target.value)}>
            <option value="">All</option>{Object.entries(ROOM_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Form.Select><Form.Control.Feedback type="invalid">{roomFields.status}</Form.Control.Feedback>
        </Form.Group>
      </div>
      {catalog.loading ? <p role="status"><Spinner size="sm" animation="border" aria-hidden="true" /> Loading meeting rooms...</p>
        : catalog.error ? <ReadError error={catalog.error} retry={catalog.reload} label="Retry rooms" />
          : !catalog.records.length ? <Alert variant="light">No rooms match the selected availability.</Alert>
            : <Row className="g-3">{catalog.records.map(room => <Col key={room.id} md={6} xl={3}><Card className="h-100 border-0 shadow-sm"><Card.Body>
              <div className="d-flex justify-content-between align-items-start gap-2"><h3 className="h5 text-break">{room.name}</h3>
                <Badge bg={room.status === 'available' ? 'success' : 'secondary'}>{ROOM_STATUS_LABELS[room.status] ?? 'Unavailable'}</Badge></div>
              <div className="small text-secondary"><p className="mb-1"><MapPin size={14} aria-hidden="true" /> {room.location ?? 'Location unavailable'}</p>
                <p><UsersRound size={14} aria-hidden="true" /> Up to {room.capacity} people</p>
                <p className="mb-0" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{room.amenities}</p></div>
              {manages && <Button className="mt-3" size="sm" variant="outline-secondary" aria-label={'Edit ' + room.name} onClick={() => setDialog({ kind: 'room', roomId: room.id })}>Edit room</Button>}
            </Card.Body></Card></Col>)}</Row>}
      <PageButtons page={catalog} label="rooms" />
    </section>

    <Card className="border-0 shadow-sm"><Card.Header className="bg-white border-0 p-4 pb-2"><h2 className="h5 mb-1">{periodName} reservations</h2>
      <p className="small text-secondary mb-0">Shared office schedule · Asia/Dhaka{!schedule.loading && !schedule.error ? ' · ' + schedule.records.length + ' on this page' : ''}</p>
    </Card.Header><Card.Body className="p-4">
      <Row className="g-3 mb-4"><Col sm={4}><Form.Group controlId="reservation-period"><Form.Label>Reservation period</Form.Label>
        <Form.Select value={schedule.query.period} isInvalid={Boolean(bookingFields.period)} onChange={event => schedule.updateFilter('period', event.target.value)}>
          <option value="upcoming">Upcoming</option><option value="past">Past</option><option value="all">All dates</option>
        </Form.Select><Form.Control.Feedback type="invalid">{bookingFields.period}</Form.Control.Feedback>
      </Form.Group></Col><Col sm={4}><Form.Group controlId="reservation-status"><Form.Label>Reservation status</Form.Label>
        <Form.Select value={schedule.query.status} isInvalid={Boolean(bookingFields.status)} onChange={event => schedule.updateFilter('status', event.target.value)}>
          <option value="">Not cancelled</option>{Object.entries(BOOKING_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Form.Select><Form.Control.Feedback type="invalid">{bookingFields.status}</Form.Control.Feedback>
      </Form.Group></Col><Col sm={4}><Form.Group controlId="reservation-room-filter"><Form.Label>Reservation room</Form.Label>
        <Form.Select value={schedule.query.roomId} isInvalid={Boolean(bookingFields.roomId)} onChange={event => schedule.updateFilter('roomId', event.target.value)}>
          <option value="">All rooms</option>{roomOptions.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
        </Form.Select><Form.Control.Feedback type="invalid">{bookingFields.roomId}</Form.Control.Feedback>
        <Form.Text>Choices come from viewed rooms and reservations.</Form.Text>
      </Form.Group></Col></Row>
      {schedule.loading ? <p role="status"><Spinner size="sm" animation="border" aria-hidden="true" /> Loading reservations...</p>
        : schedule.error ? <ReadError error={schedule.error} retry={schedule.reload} label="Retry reservations" />
          : !schedule.records.length ? <Alert variant="light">No reservations match the selected filters.</Alert>
            : <div className="table-responsive"><Table hover className="mb-0 align-middle"><thead className="table-light"><tr><th>Room</th><th>Date and time</th><th>Organizer</th><th>Purpose</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>{schedule.records.map(booking => {
                const canCancel = booking.status !== 'cancelled' && (manages || booking.bookedById?.toLowerCase() === user.id.toLowerCase());
                return <tr key={booking.id}><td className="fw-semibold">{booking.roomName ?? 'Room removed'}</td>
                  <td><div><CalendarDays size={14} aria-hidden="true" /> <time dateTime={booking.date}>{booking.date}</time></div><div className="small text-secondary">{booking.startTime} – {booking.endTime}</div></td>
                  <td>{booking.bookedBy ?? 'Organizer unavailable'}</td><td style={{ overflowWrap: 'anywhere' }}>{booking.purpose}</td>
                  <td><Badge bg={statusVariant(BOOKING_STATUS_LABELS[booking.status])}>{BOOKING_STATUS_LABELS[booking.status] ?? 'Status unavailable'}</Badge></td>
                  <td>{canCancel ? <Button size="sm" variant="outline-danger" aria-label={'Cancel reservation for ' + (booking.roomName ?? 'removed room') + ' on ' + booking.date + ' at ' + booking.startTime}
                    onClick={() => setDialog({ kind: 'cancel', booking })}>Cancel</Button> : <span className="text-secondary">—</span>}</td></tr>;
              })}</tbody></Table></div>}
      <PageButtons page={schedule} label="reservations" />
    </Card.Body></Card>
    {dialog?.kind === 'book' && <RoomBookingModal userId={user.id} onHide={() => setDialog(null)} onSaved={booked} onCheckList={checkBooking} />}
    {dialog?.kind === 'room' && manages && <RoomEditorModal key={String(dialog.roomId)} roomId={dialog.roomId} userId={user.id}
      onHide={() => setDialog(null)} onSaved={roomSaved} onCheckList={checkRoom} />}
    {dialog?.kind === 'cancel' && <CancelRoomBookingModal booking={dialog.booking} userId={user.id} onHide={() => setDialog(null)} onSaved={cancelled} onCheckList={checkData} />}
  </>;
}

export default function MeetingRooms() {
  const { currentUser } = useAuth();
  if (!currentUser) return <Alert variant="warning">Sign in to view meeting rooms.</Alert>;
  return <RoomWorkspace key={currentUser.id + ':' + currentUser.role} user={currentUser} />;
}
