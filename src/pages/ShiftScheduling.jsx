/**
 * ShiftScheduling.jsx — Manage the team roster, shifts and swap requests.
 *
 * Managers/HR/admins assign shifts (validating dates, times and overlaps);
 * employees can request a swap of two upcoming shifts, which staff then approve
 * or reject after re-validating participants and scheduling conflicts.
 */
import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Alert, Button, Card, Col, Form, Row, Table } from 'react-bootstrap';

import { useAuth } from '../context/AuthContext.jsx';
import { demoUsers, getTodayISO } from '../services/mockData.js';
import { useDemoState } from '../services/useDemoState.js';

/** Shifts and swaps both start empty. */
const initialShifts = [];
/** Blank shift-assignment form. */
const blankShift = { userId: '', date: '', startTime: '', endTime: '' };
/**
 * Whether a roster record represents an active employee (tolerant of the
 * several status flags used across the demo).
 * @param {Object|undefined} user - Roster record.
 * @returns {boolean} True when the employee can be scheduled.
 */
const isActive = (user) => user && user.active !== false && user.isActive !== false && !['inactive', 'disabled', 'suspended'].includes(String(user.status ?? '').toLowerCase());
/**
 * Whether two shifts overlap on the same day (half-open interval).
 * @param {{ date: string, startTime: string, endTime: string }} a - First shift.
 * @param {{ date: string, startTime: string, endTime: string }} b - Second shift.
 * @returns {boolean} True when they overlap.
 */
const overlaps = (a, b) => a.date === b.date && a.startTime < b.endTime && b.startTime < a.endTime;
/**
 * Strict ISO `YYYY-MM-DD` validation (rejects impossible dates).
 * @param {string} date - Candidate date string.
 * @returns {boolean} True when the date is a real calendar date.
 */
const validDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;

/**
 * Render the shift scheduling page.
 *
 * @returns {JSX.Element} Assignment form, roster table, swap form and swap table.
 */
export default function ShiftScheduling() {
  const { currentUser } = useAuth();
  // Managers, HR officers and admins may assign shifts and resolve swaps.
  const canManage = ['manager', 'hr', 'admin'].includes(currentUser?.role);
  const [users] = useDemoState('users', demoUsers);
  const [shifts, setShifts] = useDemoState('shifts', initialShifts);
  const [form, setForm] = useState(blankShift);
  const [swaps, setSwaps] = useDemoState('shiftSwaps', initialShifts);
  const [swapForm, setSwapForm] = useState({ fromShiftId: '', toShiftId: '' });
  // Staff see all swaps; employees see requests they raised or are targeted by.
  const visibleSwaps = swaps.filter((swap) => canManage || swap.requestedById === currentUser?.id || swap.toUserId === currentUser?.id);
  // Human-readable label for a shift, or a placeholder if it was removed.
  const shiftLabel = (shift) => shift ? `${users.find(({ id }) => id === shift.userId)?.name ?? shift.userName} · ${shift.date} ${shift.startTime}–${shift.endTime}` : 'Shift removed';

  /**
   * Request a swap between one of the viewer's upcoming shifts and another
   * employee's upcoming shift (employees only). Rejects invalid, past, inactive
   * or already-pending combinations.
   * @param {Object} event - Form submit event.
   * @returns {void}
   */
  function requestSwap(event) {
    event.preventDefault();
    if (currentUser?.role !== 'employee') return;
    setError('');
    const from = shifts.find(({ id }) => id === swapForm.fromShiftId);
    const to = shifts.find(({ id }) => id === swapForm.toShiftId);
    if (!from || !to || from.userId !== currentUser.id || to.userId === currentUser.id || from.date < getTodayISO() || to.date < getTodayISO()) return setError('Select your upcoming shift and a different employee’s upcoming shift.');
    if (![from, to].every((shift) => isActive(users.find(({ id }) => id === shift.userId)))) return setError('Cannot request a swap with an inactive employee.');
    if (swaps.some((swap) => swap.status === 'Pending' && [swap.fromShiftId, swap.toShiftId].some((id) => id === from.id || id === to.id))) return setError('One of these shifts already has a pending swap request.');
    setSwaps((previous) => [...previous, { id: crypto.randomUUID(), fromShiftId: from.id, toShiftId: to.id, fromUserId: from.userId, toUserId: to.userId, requestedById: currentUser.id, requestedBy: currentUser.name, status: 'Pending', requestedAt: new Date().toISOString() }]);
    setSwapForm({ fromShiftId: '', toShiftId: '' });
  }

  /**
   * Approve or reject a pending swap. Approval re-validates both shifts and
   * applies the exchange, rolling it back if it would create a conflict.
   * @param {string} id - Swap id.
   * @param {'Approved'|'Rejected'} status - Decision.
   * @returns {void}
   */
  function resolveSwap(id, status) {
    if (!canManage || !['Approved', 'Rejected'].includes(status)) return;
    const swap = swaps.find((item) => item.id === id);
    if (!swap || swap.status !== 'Pending') return;
    setError('');
    if (status === 'Approved') {
      const from = shifts.find(({ id }) => id === swap.fromShiftId);
      const to = shifts.find(({ id }) => id === swap.toShiftId);
      if (!from || !to || from.id === to.id || from.userId !== swap.fromUserId || to.userId !== swap.toUserId || from.userId === to.userId || swap.requestedById !== from.userId || from.date < getTodayISO() || to.date < getTodayISO()) return setError('These shifts have changed or are no longer upcoming. Reject this request and ask for a new swap.');
      if (![from, to].every((shift) => isActive(users.find(({ id }) => id === shift.userId)))) return setError('A swap participant is inactive.');
      const nextShifts = shifts.map((shift) => shift.id === from.id ? { ...shift, userId: to.userId, userName: users.find(({ id }) => id === to.userId).name } : shift.id === to.id ? { ...shift, userId: from.userId, userName: users.find(({ id }) => id === from.userId).name } : shift);
      if (nextShifts.some((shift, index) => [from.id, to.id].includes(shift.id) && nextShifts.some((other, otherIndex) => index !== otherIndex && shift.userId === other.userId && overlaps(shift, other)))) return setError('Swap would create a scheduling conflict. Resolve the overlapping shift first.');
      setShifts(nextShifts);
    }
    setSwaps((previous) => previous.map((item) => item.id === id && item.status === 'Pending' ? { ...item, status, reviewedById: currentUser.id, reviewedAt: new Date().toISOString() } : item));
  }
  const [error, setError] = useState('');
  /**
   * Build a change handler for one shift-form field.
   * @param {string} key - Field name.
   * @returns {(event: Object) => void} Handler writing the field's value.
   */
  const field = (key) => (event) => setForm((previous) => ({ ...previous, [key]: event.target.value }));

  /**
   * Assign a new shift to an active employee (staff only), rejecting invalid
   * dates/times and overlaps.
   * @param {Object} event - Form submit event.
   * @returns {void}
   */
  function assign(event) {
    event.preventDefault();
    if (!canManage) return;
    setError('');
    const user = users.find(({ id }) => id === form.userId);
    if (!isActive(user)) return setError('Select an active employee.');
    if (!validDate(form.date) || form.date < getTodayISO()) return setError('Select a valid date today or later.');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.startTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(form.endTime) || form.startTime >= form.endTime) return setError('End time must be after start time. Split overnight shifts across dates.');
    if (shifts.some((shift) => shift.userId === user.id && overlaps(shift, form))) return setError('This shift overlaps an existing shift for this employee.');
    setShifts((previous) => [...previous, { ...form, id: crypto.randomUUID(), userName: user.name, assignedById: currentUser.id }]);
    setForm(blankShift);
  }

  return <>
    <div className="mb-4"><h1 className="h3"><CalendarClock size={25} className="me-2" />Shift Scheduling</h1><p className="text-secondary">Coordinate the team roster. Times use the office local timezone; overnight shifts must be split across dates.</p></div>
    {error && <Alert variant="danger" role="alert">{error}</Alert>}
    {canManage && <Card className="border-0 shadow-sm mb-4"><Card.Body><h2 className="h5">Assign a shift</h2><Form noValidate onSubmit={assign}><Row className="g-3">
      <Col md={4}><Form.Group controlId="shift-user"><Form.Label>Employee</Form.Label><Form.Select value={form.userId} onChange={field('userId')}><option value="">Select active employee</option>{users.filter(isActive).map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}</Form.Select></Form.Group></Col>
      <Col sm={4} md={3}><Form.Group controlId="shift-date"><Form.Label>Date</Form.Label><Form.Control type="date" min={getTodayISO()} value={form.date} onChange={field('date')} /></Form.Group></Col>
      <Col sm={4} md={2}><Form.Group controlId="shift-start"><Form.Label>Start time</Form.Label><Form.Control type="time" value={form.startTime} onChange={field('startTime')} /></Form.Group></Col>
      <Col sm={4} md={2}><Form.Group controlId="shift-end"><Form.Label>End time</Form.Label><Form.Control type="time" value={form.endTime} onChange={field('endTime')} /></Form.Group></Col>
      <Col xs={12}><Button type="submit">Assign shift</Button></Col>
    </Row></Form></Card.Body></Card>}
    <Card className="border-0 shadow-sm mb-4"><Card.Body><h2 className="h5">Team roster</h2>{shifts.length ? <div className="table-responsive"><Table aria-label="Shift roster" className="align-middle"><thead><tr><th>Employee</th><th>Date</th><th>Time</th></tr></thead><tbody>{[...shifts].sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`)).map((shift) => <tr key={shift.id}><td>{users.find(({ id }) => id === shift.userId)?.name ?? shift.userName}</td><td>{shift.date}</td><td>{shift.startTime}–{shift.endTime}</td></tr>)}</tbody></Table></div> : <p className="text-secondary mb-0">No shifts scheduled.</p>}</Card.Body></Card>
    {currentUser?.role === 'employee' && <Card className="border-0 shadow-sm mb-4"><Card.Body><h2 className="h5">Request a shift swap</h2><p className="text-secondary small">Choose two shifts to exchange. A manager, HR officer or administrator must approve the exchange.</p><Form noValidate onSubmit={requestSwap}><Row className="g-3"><Col md={6}><Form.Group controlId="swap-from"><Form.Label>Your shift</Form.Label><Form.Select value={swapForm.fromShiftId} onChange={(event) => setSwapForm((previous) => ({ ...previous, fromShiftId: event.target.value }))}><option value="">Select your shift</option>{shifts.filter((shift) => shift.userId === currentUser.id && shift.date >= getTodayISO()).map((shift) => <option key={shift.id} value={shift.id}>{shiftLabel(shift)}</option>)}</Form.Select></Form.Group></Col><Col md={6}><Form.Group controlId="swap-to"><Form.Label>Swap with shift</Form.Label><Form.Select value={swapForm.toShiftId} onChange={(event) => setSwapForm((previous) => ({ ...previous, toShiftId: event.target.value }))}><option value="">Select another employee’s shift</option>{shifts.filter((shift) => shift.userId !== currentUser.id && shift.date >= getTodayISO() && isActive(users.find(({ id }) => id === shift.userId))).map((shift) => <option key={shift.id} value={shift.id}>{shiftLabel(shift)}</option>)}</Form.Select></Form.Group></Col><Col xs={12}><Button type="submit">Request swap</Button></Col></Row></Form></Card.Body></Card>}
    <Card className="border-0 shadow-sm"><Card.Body><h2 className="h5">Swap requests</h2>{visibleSwaps.length ? <div className="table-responsive"><Table aria-label="Shift swap requests" className="align-middle"><thead><tr><th>Requested by</th><th>Offered shift</th><th>Requested shift</th><th>Status</th><th>Review</th></tr></thead><tbody>{visibleSwaps.map((swap) => <tr key={swap.id}><td>{swap.requestedBy ?? users.find(({ id }) => id === swap.requestedById)?.name}</td><td>{shiftLabel(shifts.find(({ id }) => id === swap.fromShiftId))}</td><td>{shiftLabel(shifts.find(({ id }) => id === swap.toShiftId))}</td><td>{swap.status}</td><td>{canManage && swap.status === 'Pending' ? <div className="d-flex gap-2"><Button size="sm" variant="outline-success" onClick={() => resolveSwap(swap.id, 'Approved')}>Approve swap</Button><Button size="sm" variant="outline-danger" onClick={() => resolveSwap(swap.id, 'Rejected')}>Reject swap</Button></div> : <span className="text-secondary small">{swap.status === 'Pending' ? 'Awaiting review' : 'Reviewed'}</span>}</td></tr>)}</tbody></Table></div> : <p className="text-secondary mb-0">No swap requests.</p>}</Card.Body></Card>
  </>;
}
