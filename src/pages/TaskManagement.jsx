/** Database task listing and authorized task mutations. */
import { useEffect, useRef, useState } from 'react';
import { ClipboardList, Filter, Plus, RefreshCw, Search } from 'lucide-react';
import { toast } from 'react-toastify';
import { Alert, Badge, Button, Card, Col, Form, Row, Spinner, Table } from 'react-bootstrap';
import { useAuth } from '../context/AuthContext.jsx';
import { priorityVariant } from '../services/badgeVariants.js';
import { ApiError } from '../services/apiClient.js';
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from '../services/taskApi.js';
import { useTaskList } from '../services/useTaskList.js';
import CreateTaskModal from '../components/CreateTaskModal.jsx';
import TaskStatusEditor from '../components/TaskStatusEditor.jsx';
import EditTaskModal from '../components/EditTaskModal.jsx';
import DeleteTaskModal from '../components/DeleteTaskModal.jsx';

function TaskList({ user }) {
  const list = useTaskList();
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [deletingTask, setDeletingTask] = useState(null);
  const [statusWarning, setStatusWarning] = useState(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const canManage = ['manager', 'admin'].includes(user.role);
  function checkList() { setCreating(false); list.resetFilters(); }
  function created() { checkList(); toast.success('Task created and assigned.'); }
  function checkEditedList() { setEditingId(null); list.refreshAfterMutation(); }
  function edited() {
    if (!mounted.current) return;
    checkEditedList();
    toast.success('Task details updated.');
  }
  function checkDeletedList() { setDeletingTask(null); list.refreshAfterMutation(); }
  function deleted() {
    if (!mounted.current) return;
    checkDeletedList();
    toast.success('Task deleted.');
  }
  function checkStatusList() {
    if (!mounted.current) return;
    setStatusWarning(null);
    list.refreshAfterMutation();
  }
  function statusUncertain(error) { if (mounted.current) setStatusWarning(error.message); }
  function statusSaved() {
    if (!mounted.current) return;
    list.refreshAfterMutation();
    toast.success('Task status updated.');
  }
  const fields = list.error instanceof ApiError ? list.error.fieldErrors : {};
  const hasFilters = ['search', 'status', 'priority', 'assigneeId'].some(field => Boolean(list.query[field]));
  const sessionEnded = list.error?.status === 401;
  const errorMessage = list.error instanceof ApiError ? list.error.message : 'Tasks could not be loaded. Please try again.';

  return <>
    <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
      <div>
        <h1 className="h3 mb-1">Task Management</h1>
        <p className="text-secondary mb-0">View and filter work across the office.</p>
      </div>
      <div className="d-flex flex-wrap gap-2">
        <Button variant="outline-primary" disabled={list.loading} onClick={list.reload}>
          <RefreshCw size={17} aria-hidden="true" /> <span className="ms-1">Refresh tasks</span>
        </Button>
        {canManage && <Button onClick={() => { setDeletingTask(null); setEditingId(null); setCreating(true); }}><Plus size={17} aria-hidden="true" /> <span className="ms-1">Create task</span></Button>}
      </div>
    </div>

    <Card className="border-0 shadow-sm mb-4">
      <Card.Body>
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
          <div className="d-flex align-items-center gap-2"><Filter size={18} aria-hidden="true" /><span className="fw-semibold">Filter tasks</span></div>
          <Button size="sm" variant="link" onClick={list.resetFilters}>Reset filters</Button>
        </div>
        <Row className="g-3">
          <Col md={6}>
            <Form.Group controlId="task-search">
              <Form.Label className="small text-secondary">Search</Form.Label>
              <div className="input-group has-validation">
                <span className="input-group-text bg-white"><Search size={16} aria-hidden="true" /></span>
                <Form.Control value={list.search} maxLength={400} placeholder="Search task or assignee"
                  isInvalid={Boolean(fields.search)} onChange={event => list.setSearch(event.target.value)} />
                <Form.Control.Feedback type="invalid">{fields.search}</Form.Control.Feedback>
              </div>
            </Form.Group>
          </Col>
          <Col sm={4} md={2}>
            <Form.Group controlId="task-filter-status">
              <Form.Label className="small text-secondary">Status</Form.Label>
              <Form.Select value={list.query.status} isInvalid={Boolean(fields.status)} onChange={event => list.updateFilter('status', event.target.value)}>
                <option value="">All</option>
                {Object.entries(TASK_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Form.Select>
              <Form.Control.Feedback type="invalid">{fields.status}</Form.Control.Feedback>
            </Form.Group>
          </Col>
          <Col sm={4} md={2}>
            <Form.Group controlId="task-filter-priority">
              <Form.Label className="small text-secondary">Priority</Form.Label>
              <Form.Select value={list.query.priority} isInvalid={Boolean(fields.priority)} onChange={event => list.updateFilter('priority', event.target.value)}>
                <option value="">All</option>
                {Object.entries(TASK_PRIORITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Form.Select>
              <Form.Control.Feedback type="invalid">{fields.priority}</Form.Control.Feedback>
            </Form.Group>
          </Col>
          <Col sm={4} md={2}>
            <Form.Group controlId="task-filter-assignee">
              <Form.Label className="small text-secondary">Assignee</Form.Label>
              <Form.Select value={list.query.assigneeId} disabled={user.role === 'employee'}
                isInvalid={Boolean(fields.assigneeId)} onChange={event => list.updateFilter('assigneeId', event.target.value)}>
                <option value="">All</option>
                {list.assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
              </Form.Select>
              <Form.Text>From viewed tasks</Form.Text>
              <Form.Control.Feedback type="invalid">{fields.assigneeId}</Form.Control.Feedback>
            </Form.Group>
          </Col>
        </Row>
      </Card.Body>
    </Card>

    {statusWarning && <Alert variant="warning">
      <p>{statusWarning}</p><Button size="sm" onClick={checkStatusList}>Check task list</Button>
    </Alert>}
    <Card className="border-0 shadow-sm">
      <Card.Header className="d-flex align-items-center justify-content-between bg-white border-0 p-4 pb-2">
        <div><h2 className="h5 mb-1">Tasks</h2>
          {!list.loading && !list.error && <p className="text-secondary small mb-0">{list.tasks.length} task{list.tasks.length === 1 ? '' : 's'} on this page</p>}
        </div><ClipboardList className="text-secondary" size={20} aria-hidden="true" />
      </Card.Header>
      <Card.Body className="p-0" aria-busy={list.loading}>
        {list.loading ? <div role="status" className="d-flex align-items-center justify-content-center py-5 text-secondary">
          <Spinner animation="border" aria-hidden="true" /><span className="ms-2">Loading tasks...</span>
        </div> : list.error ? <Alert variant="danger" className="m-4">
          <p>{errorMessage}</p>
          {sessionEnded ? <a className="btn btn-primary" href="/login">Sign in again</a> : <Button onClick={list.reload}>Try again</Button>}
        </Alert> : list.tasks.length ? <div className="table-responsive">
          <Table className="mb-0 align-middle" hover>
            <thead className="table-light"><tr><th className="ps-4">Task</th><th>Assignee</th><th>Priority</th><th>Due date</th><th>Status</th>{canManage && <th>Actions</th>}</tr></thead>
            <tbody>{list.tasks.map(task => {
              const priority = TASK_PRIORITY_LABELS[task.priority];
              return <tr key={task.id}>
                <td className="ps-4"><div className="fw-semibold">{task.title}</div><div className="text-secondary small">{task.description}</div></td>
                <td>{task.assignees.length ? task.assignees.map(person => <div key={person.id}>{person.name}</div>) : <span className="text-secondary">Unassigned</span>}</td>
                <td><Badge bg={priorityVariant(priority)} text={priority === 'Medium' ? 'dark' : undefined}>{priority}</Badge></td>
                <td>{task.dueDate ? <time dateTime={task.dueDate}>{task.dueDate}</time> : <span className="text-secondary">Not set</span>}</td>
                <td><TaskStatusEditor key={task.id + ':' + task.status} task={task} user={user}
                  onSaved={statusSaved} onCheckList={checkStatusList} onUncertain={statusUncertain} /></td>
                {canManage && <td><div className="d-flex gap-2">
                  <Button size="sm" variant="outline-primary" aria-label={'Edit ' + task.title}
                    onClick={() => { setCreating(false); setDeletingTask(null); setEditingId(task.id); }}>Edit</Button>
                  <Button size="sm" variant="outline-danger" aria-label={'Delete ' + task.title}
                    onClick={() => { setCreating(false); setEditingId(null); setDeletingTask(task); }}>Delete</Button>
                </div></td>}
              </tr>;
            })}</tbody>
          </Table>
        </div> : <Alert className="m-4" variant="light">
          {hasFilters ? 'No tasks match the selected filters.' : 'No tasks are available for your account yet.'}
        </Alert>}
      </Card.Body>
      <Card.Footer className="bg-white border-0 d-flex align-items-center justify-content-between gap-2 p-4">
        <Button variant="outline-secondary" disabled={list.loading || Boolean(list.error) || list.pageNumber === 1} onClick={list.previousPage}>Previous page</Button>
        <span className="small text-secondary">Page {list.pageNumber}</span>
        <Button variant="outline-secondary" disabled={list.loading || Boolean(list.error) || !list.pagination?.hasMore} onClick={list.nextPage}>Next page</Button>
      </Card.Footer>
    </Card>
    {creating && canManage && <CreateTaskModal userId={user.id} onHide={() => setCreating(false)} onCreated={created} onCheckList={checkList} />}
    {editingId !== null && canManage && <EditTaskModal key={editingId} taskId={editingId} userId={user.id}
      onHide={() => setEditingId(null)} onSaved={edited} onCheckList={checkEditedList} />}
    {deletingTask && canManage && <DeleteTaskModal key={deletingTask.id} task={deletingTask} userId={user.id}
      onHide={() => setDeletingTask(null)} onDeleted={deleted} onCheckList={checkDeletedList} />}
  </>;
}

export default function TaskManagement() {
  const { currentUser } = useAuth();
  if (!currentUser) return <Alert variant="warning">Sign in to view tasks.</Alert>;
  // A different account or role gets fresh filters, rows and assignee options.
  return <TaskList key={currentUser.id + ':' + currentUser.role} user={currentUser} />;
}
