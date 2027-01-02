import { Button, Modal, Spinner } from 'react-bootstrap';
import { roomApi } from '../services/roomApi.js';
import { RoomMutationError, useRoomMutation } from './RoomMutation.jsx';

export default function CancelRoomBookingModal({ booking, userId, onHide, onSaved, onCheckList }) {
  const mutation = useRoomMutation({ onSaved, onCheckList, refreshStatuses: [404, 409] });
  return <Modal show centered aria-labelledby="cancel-room-booking-heading" onHide={() => mutation.close(onHide)} backdrop={mutation.saving ? 'static' : true} keyboard={!mutation.saving}>
    <Modal.Header closeButton={!mutation.saving}><Modal.Title id="cancel-room-booking-heading">Cancel reservation</Modal.Title></Modal.Header>
    <Modal.Body><p>Cancel <strong>{booking.purpose || 'this reservation'}</strong> in {booking.roomName ?? 'the removed room'}?</p>
      <p>{booking.date} · {booking.startTime} – {booking.endTime}</p>
      <p className="small text-secondary">The reservation stays in history. Its time slot becomes available after cancellation.</p>
      <RoomMutationError mutation={mutation} onCheckList={onCheckList} />
    </Modal.Body><Modal.Footer><Button variant="outline-secondary" disabled={mutation.saving} onClick={() => mutation.close(onHide)}>{mutation.mustCheck ? 'Close and refresh' : 'Keep reservation'}</Button>
      <Button variant="danger" disabled={mutation.saving || mutation.mustCheck} onClick={() => mutation.run(() => roomApi.cancelBooking(booking.id,
        { expectedUserId: userId, expectedOrganizerId: booking.bookedById }))}>
        {mutation.saving ? <><Spinner animation="border" size="sm" aria-hidden="true" /> Cancelling...</> : 'Confirm cancellation'}
      </Button>
    </Modal.Footer>
  </Modal>;
}
