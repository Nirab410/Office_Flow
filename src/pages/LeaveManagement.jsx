/** Request history and personal balances come from authenticated database reads. */
import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Plus, RefreshCw } from 'lucide-react';
import { toast } from 'react-toastify';
import { Alert, Badge, Button, Card, Col, Form, ProgressBar, Row, Spinner, Table } from 'react-bootstrap';
import { useAuth } from '../context/AuthContext.jsx';
import { ApiError } from '../services/apiClient.js';
import { LEAVE_STATUS_LABELS } from '../services/leaveApi.js';
import { useLeaveBalances, useLeaveList } from '../services/useLeaveData.js';
import { officeToday } from '../services/officeDate.js';
import { statusVariant } from '../services/badgeVariants.js';
import LeaveApplicationModal from '../components/LeaveApplicationModal.jsx';
import LeaveReviewModal from '../components/LeaveReviewModal.jsx';

function ReadError({ error, onRetry, balances = false }) {
  const message = error instanceof ApiError ? error.message : 'Leave information could not be loaded. Please try again.';
  return <Alert variant={balances && error?.status === 403 ? 'info' : 'danger'}>
    <p>{message}</p>
    {error?.status === 401 ? <a href="/login" className="btn btn-primary">Sign in again</a>
      : <Button size="sm" onClick={onRetry}>{balances ? 'Retry balances' : 'Retry requests'}</Button>}
  </Alert>;
}

function LeaveWorkspace({ user }) {
  const list = useLeaveList();
  const [year, setYear] = useState(() => Number(officeToday().slice(0, 4)));
  const [yearInput, setYearInput] = useState(() => String(year));
  const [yearError, setYearError] = useState('');
  const balances = useLeaveBalances(year, user.id);
  const [applicationTypes, setApplicationTypes] = useState(null);
  const [review, setReview] = useState(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const configuredTypes = (balances.summary?.balances ?? []).map(row => row.type);
  const canApply = ['employee', 'manager', 'hr', 'admin'].includes(user.role);
  const canReview = ['manager', 'hr', 'admin'].includes(user.role);
  const types = [...new Set([...(balances.summary?.balances ?? []).map(row => row.type), ...list.types, list.query.type].filter(Boolean))].sort();
  const fields = list.error instanceof ApiError ? list.error.fieldErrors : {};
  function refresh() { list.reload(); balances.reload(); }
  function checkApplications() {
    if (!mounted.current) return;
    setApplicationTypes(null); list.resetFilters(); balances.reload();
  }
  function submitted() {
    if (!mounted.current) return;
    checkApplications(); toast.success('Leave application submitted.');
  }
  function checkReviews() {
    if (!mounted.current) return;
    setReview(null); list.reload(); balances.reload();
  }
  function reviewed(leave) {
    if (!mounted.current) return;
    checkReviews(); toast.success('Leave request ' + leave.status + '.');
  }
  function loadYear(event) {
    event.preventDefault();
    if (!/^[1-9]\d{0,3}$/.test(yearInput)) { setYearError('Enter a calendar year from 1 to 9999.'); return; }
    setYearError('');
    const next = Number(yearInput);
    if (next === year) balances.reload();
    else setYear(next);
  }
  const filtered = Boolean(list.query.status || list.query.type);

  return <>
    <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
      <div><h1 className="h3 mb-1">Leave Management</h1><p className="text-secondary mb-0">View leave requests and your yearly allowance.</p></div>
      <div className="d-flex flex-wrap gap-2"><Button variant="outline-primary" disabled={list.loading || balances.loading} onClick={refresh}>
        <RefreshCw size={17} aria-hidden="true" /> <span className="ms-1">Refresh leave information</span>
      </Button>{canApply && <Button disabled={balances.loading || Boolean(balances.error) || !configuredTypes.length}
        onClick={() => { setReview(null); setApplicationTypes([...configuredTypes]); }}><Plus size={17} aria-hidden="true" /> <span className="ms-1">Apply for leave</span></Button>}</div>
    </div>

    <section aria-labelledby="leave-balances-heading" className="mb-4">
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-3">
        <h2 id="leave-balances-heading" className="h5 mb-0">My leave balances · {year}</h2>
        <Form noValidate onSubmit={loadYear} className="d-flex align-items-end gap-2">
          <Form.Group controlId="leave-balance-year"><Form.Label className="small">Balance year</Form.Label>
            <Form.Control type="number" min="1" max="9999" step="1" value={yearInput} isInvalid={Boolean(yearError)}
              onChange={event => { setYearInput(event.target.value); setYearError(''); }} style={{ maxWidth: 130 }} />
            <Form.Control.Feedback type="invalid">{yearError}</Form.Control.Feedback>
          </Form.Group>
          <Button type="submit" variant="outline-secondary" disabled={balances.loading}>Load year</Button>
        </Form>
      </div>
      {balances.loading ? <p role="status"><Spinner size="sm" animation="border" aria-hidden="true" /> Loading balances...</p>
        : balances.error ? <ReadError balances error={balances.error} onRetry={balances.reload} />
          : balances.summary.balances.length ? <Row className="g-3">{balances.summary.balances.map((row, index) => {
            const tone = ['primary', 'danger', 'warning', 'secondary'][index % 4];
            return <Col key={row.type} md={6} xl={3}><Card className="h-100 border-0 shadow-sm"><Card.Body>
              <div className="d-flex justify-content-between"><div><div className="text-secondary small">{row.type}</div>
                <div className="h4 mt-2 mb-1">{row.quotaExempt ? 'No quota' : <>{row.remainingDays} <span className="fs-6 fw-normal text-secondary">remaining</span></>}</div>
              </div><CalendarDays className={'text-' + tone} size={21} aria-hidden="true" /></div>
              {!row.quotaExempt && <ProgressBar className="mt-3" aria-label={row.type + ' allowance used'}
                now={row.totalDays > 0 ? Math.min(100, row.usedDays / row.totalDays * 100) : 0} variant={tone} />}
              <div className="d-flex justify-content-between mt-2 text-secondary small"><span>{row.usedDays} used</span>
                <span>{row.quotaExempt ? 'Unpaid leave' : row.totalDays + ' total'}</span></div>
            </Card.Body></Card></Col>;
          })}</Row> : <Alert variant="info">No leave types are configured for your balances yet.</Alert>}
    </section>

    <Card className="border-0 shadow-sm mb-4"><Card.Body>
      <div className="d-flex justify-content-between align-items-center mb-3"><h2 className="h6 mb-0">Filter requests</h2>
        <Button size="sm" variant="link" onClick={list.resetFilters}>Reset filters</Button></div>
      <Row className="g-3"><Col sm={6}><Form.Group controlId="leave-filter-status"><Form.Label>Status</Form.Label>
        <Form.Select value={list.query.status} isInvalid={Boolean(fields.status)} onChange={event => list.updateFilter('status', event.target.value)}>
          <option value="">All</option>{Object.entries(LEAVE_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Form.Select><Form.Control.Feedback type="invalid">{fields.status}</Form.Control.Feedback>
      </Form.Group></Col><Col sm={6}><Form.Group controlId="leave-filter-type"><Form.Label>Leave type</Form.Label>
        <Form.Select value={list.query.type} isInvalid={Boolean(fields.type)} onChange={event => list.updateFilter('type', event.target.value)}>
          <option value="">All</option>{types.map(type => <option key={type} value={type}>{type}</option>)}
        </Form.Select><Form.Control.Feedback type="invalid">{fields.type}</Form.Control.Feedback>
      </Form.Group></Col></Row>
    </Card.Body></Card>

    <Card className="border-0 shadow-sm"><Card.Header className="bg-white border-0 p-4 pb-2">
      <h2 className="h5 mb-1">{user.role === 'employee' ? 'My leave requests' : 'Workspace leave requests'}</h2>
      {!list.loading && !list.error && <p className="small text-secondary mb-0">{list.leaves.length} request{list.leaves.length === 1 ? '' : 's'} on this page</p>}
    </Card.Header><Card.Body className="p-4" aria-busy={list.loading}>
      {list.loading ? <p role="status"><Spinner size="sm" animation="border" aria-hidden="true" /> Loading leave requests...</p>
        : list.error ? <ReadError error={list.error} onRetry={list.reload} />
          : list.leaves.length ? <div className="table-responsive"><Table hover className="mb-0 align-middle">
            <thead className="table-light"><tr><th>Employee and reason</th><th>Type</th><th>Dates</th><th>Days</th><th>Status</th>{canReview && <th>Review</th>}</tr></thead>
            <tbody>{list.leaves.map(leave => <tr key={leave.id}>
              <td><div className="fw-semibold">{leave.employeeName}</div><div className="small text-secondary" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{leave.reason}</div></td>
              <td>{leave.type}</td><td><time dateTime={leave.startDate}>{leave.startDate}</time> – <time dateTime={leave.endDate}>{leave.endDate}</time></td>
              <td>{leave.days}</td><td><Badge bg={statusVariant(LEAVE_STATUS_LABELS[leave.status])}
                text={leave.status === 'pending' ? 'dark' : undefined}>{LEAVE_STATUS_LABELS[leave.status]}</Badge></td>
              {canReview && <td>{leave.status === 'pending' && leave.employeeUserId.toLowerCase() !== user.id.toLowerCase()
                ? <div className="d-flex gap-2">{[['approved', 'Approve', 'success'], ['rejected', 'Reject', 'danger']].map(([decision, action, tone]) =>
                  <Button key={decision} size="sm" variant={'outline-' + tone} aria-label={action + ' leave for ' + leave.employeeName}
                    onClick={() => { setApplicationTypes(null); setReview({ leave, decision }); }}>{action}</Button>)}
                </div> : <span className="small text-secondary">{leave.status === 'pending' ? 'Another reviewer required' : '—'}</span>}</td>}
            </tr>)}</tbody>
          </Table></div> : <Alert variant="light" className="mb-0">{filtered ? 'No leave requests match the selected filters.' : 'No leave requests are available for your account yet.'}</Alert>}
    </Card.Body><Card.Footer className="bg-white border-0 d-flex justify-content-between align-items-center gap-2 p-4">
      <Button variant="outline-secondary" disabled={list.loading || Boolean(list.error) || list.pageNumber === 1} onClick={list.previousPage}>Previous page</Button>
      <span className="small text-secondary">Page {list.pageNumber}</span>
      <Button variant="outline-secondary" disabled={list.loading || Boolean(list.error) || !list.pagination?.hasMore} onClick={list.nextPage}>Next page</Button>
    </Card.Footer></Card>
    {applicationTypes && canApply && <LeaveApplicationModal userId={user.id} types={applicationTypes} onHide={() => setApplicationTypes(null)}
      onSubmitted={submitted} onCheckList={checkApplications} />}
    {review && canReview && <LeaveReviewModal key={review.leave.id + ':' + review.decision} leave={review.leave} decision={review.decision}
      userId={user.id} onHide={() => setReview(null)} onReviewed={reviewed} onCheckList={checkReviews} />}
  </>;
}

export default function LeaveManagement() {
  const { currentUser } = useAuth();
  if (!currentUser) return <Alert variant="warning">Sign in to view leave information.</Alert>;
  return <LeaveWorkspace key={currentUser.id + ':' + currentUser.role} user={currentUser} />;
}
