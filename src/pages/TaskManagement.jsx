/**
 * TaskManagement.jsx — Create, assign, filter and progress workspace tasks.
 *
 * Managers/admins can create, edit and delete tasks and assign them to active
 * team members; employees may update the status of tasks assigned to them; HR
 * has read-only access. Filters: free-text search, status, priority and assignee.
 */
import { useMemo, useState } from 'react';
import { ClipboardList, Filter, Plus, Search } from 'lucide-react';
import { Alert, Badge, Button, Card, Col, Form, Modal, Row, Spinner, Table } from 'react-bootstrap';
import { toast } from 'react-toastify';

import { useAuth } from '../context/AuthContext.jsx';
import { priorityVariant, statusVariant } from '../services/badgeVariants.js';
import { demoUsers, getTodayISO, initialTasks } from '../services/mockData.js';
import { filterActiveUsers } from '../services/userFilters.js';
import { useDemoState } from '../services/useDemoState.js';
import { useSimulatedLoading } from '../services/useSimulatedLoading.js';

/** Blank task form used when creating and reset after a successful save. */
const emptyForm = { title: '', description: '', assigneeId: '', priority: 'Medium', dueDate: '' };
/** Allowed task statuses; order drives the status dropdowns. */
const statuses = ['To Do', 'In Progress', 'Completed'];
/** Allowed priorities. */
const priorities = ['Low', 'Medium', 'High'];

/**
 * Render the task management page.
 *
 * @returns {JSX.Element} The filter bar, task table and create/edit/delete modals.
 */
export default function TaskManagement() {
  const { currentUser } = useAuth();
  // Managers and admins may create, assign, edit and delete tasks.
  const canManage = ['manager', 'admin'].includes(currentUser?.role);
  const [tasks, setTasks] = useDemoState('tasks', initialTasks);
  const [users] = useDemoState('users', demoUsers);
  // Only active team members can be assigned tasks (validate against this list).
  const taskAssignees = filterActiveUsers(users);
  const [editingId, setEditingId] = useState(null);
  const [deletingTask, setDeletingTask] = useState(null);
  const [filters, setFilters] = useState({ search: '', status: 'All', priority: 'All', assignee: 'All' });
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  // Simulated short load so the page briefly shows its spinner.
  const isLoading = useSimulatedLoading(currentUser?.role);
  const [isSaving, setIsSaving] = useState(false);

  const visibleTasks = useMemo(() => {
    // Employees only ever see tasks assigned to them.
    const source = currentUser?.role === 'employee'
      ? tasks.filter((task) => task.assigneeId === currentUser.id)
      : tasks;
    const search = filters.search.toLowerCase().trim();

    return source.filter((task) => (
      (!search || `${task.title} ${task.description} ${task.assigneeName}`.toLowerCase().includes(search))
      && (filters.status === 'All' || task.status === filters.status)
      && (filters.priority === 'All' || task.priority === filters.priority)
      && (filters.assignee === 'All' || task.assigneeId === filters.assignee)
    ));
  }, [currentUser, filters, tasks]);

  /**
   * Update one form field and clear its validation message.
   * @param {string} field - Field name.
   * @param {*} value - New value.
   * @returns {void}
   */
  const updateField = (field, value) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: '' }));
  };

  /**
   * Update one list filter.
   * @param {string} field - Filter name.
   * @param {string} value - New filter value.
   * @returns {void}
   */
  const updateFilter = (field, value) => setFilters((previous) => ({ ...previous, [field]: value }));

  /**
   * Validate the task form.
   * @returns {Object} Map of field → error message (empty when valid).
   */
  const validateForm = () => {
    const nextErrors = {};
    if (!form.title.trim()) nextErrors.title = 'Task title is required.';
    if (!form.description.trim()) nextErrors.description = 'Description is required.';
    if (!form.assigneeId) nextErrors.assigneeId = 'Select an employee to assign this task.';
    else if (!taskAssignees.some(({ id }) => id === form.assigneeId)) nextErrors.assigneeId = 'Select an active team member.';
    if (!form.dueDate) nextErrors.dueDate = 'Due date is required.';
    // Past due dates are rejected, except the existing date of the task being
    // edited, so an overdue task can still be edited without redating it.
    else if (form.dueDate < getTodayISO() && form.dueDate !== tasks.find(({ id }) => id === editingId)?.dueDate) nextErrors.dueDate = 'Due date cannot be in the past.';
    return nextErrors;
  };

  /**
   * Create a new task, or save edits to the task being edited.
   * @param {Object} event - Form submit event.
   * @returns {Promise<void>}
   */
  const handleCreate = async (event) => {
    event.preventDefault();
    // Re-check permission at submit time in case the role changed while open.
    if (!canManage) return;
    const nextErrors = validateForm();
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    const assignee = taskAssignees.find(({ id }) => id === form.assigneeId);
    if (!assignee || !priorities.includes(form.priority)) return;
    setIsSaving(true);
    const values = {
      title: form.title.trim(),
      description: form.description.trim(),
      assigneeId: assignee.id,
      assigneeName: assignee.name,
      priority: form.priority,
      dueDate: form.dueDate,
    };
    setTasks((previous) => editingId
      ? previous.map((task) => task.id === editingId ? { ...task, ...values } : task)
      : [...previous, { ...values, id: `task-${Date.now()}`, status: 'To Do', createdBy: currentUser.name }]);
    setIsSaving(false);
    setShowModal(false);
    setForm(emptyForm);
    setErrors({});
    toast.success(editingId ? 'Task updated.' : 'Task created and assigned.');
    setEditingId(null);
  };

  /**
   * Open the create/edit modal, prefilled when a task is supplied.
   * @param {Object|null} [task=null] - Task to edit, or null to create.
   * @returns {void}
   */
  const openTask = (task = null) => {
    if (!canManage) return;
    setEditingId(task?.id ?? null);
    setForm(task ? { title: task.title, description: task.description, assigneeId: task.assigneeId, priority: task.priority, dueDate: task.dueDate } : emptyForm);
    setErrors({});
    setShowModal(true);
  };

  /**
   * Delete the task currently awaiting confirmation.
   * @returns {void}
   */
  const deleteTask = () => {
    if (!canManage || !deletingTask) return;
    setTasks((previous) => previous.filter(({ id }) => id !== deletingTask.id));
    setDeletingTask(null);
    toast.success('Task deleted.');
  };

  /**
   * Change a task's status. Allowed for managers/admins, or for an employee on
   * a task assigned to them.
   * @param {string} taskId - Task id.
   * @param {string} status - New status (must be one of `statuses`).
   * @returns {void}
   */
  const updateStatus = (taskId, status) => {
    const task = tasks.find(({ id }) => id === taskId);
    if (!statuses.includes(status) || (!canManage && !(currentUser?.role === 'employee' && task?.assigneeId === currentUser.id))) return;
    setTasks((previous) => previous.map((task) => (task.id === taskId ? { ...task, status } : task)));
    toast.success('Task status updated.');
  };

  if (isLoading) {
    return <div className="d-flex align-items-center justify-content-center py-5 text-secondary"><Spinner animation="border" /><span className="ms-2">Loading tasks...</span></div>;
  }

  return (
    <>
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
        <div>
          <h1 className="h3 mb-1">Task Management</h1>
          <p className="text-secondary mb-0">Create, assign and track work across the office.</p>
        </div>
        {canManage && <Button onClick={() => openTask()}><Plus size={17} /> <span className="ms-1">Create task</span></Button>}
      </div>

      <Card className="border-0 shadow-sm mb-4">
        <Card.Body>
          <div className="d-flex align-items-center gap-2 mb-3"><Filter size={18} /><span className="fw-semibold">Filter tasks</span></div>
          <Row className="g-3">
            <Col md={6}>
              <Form.Group controlId="task-search"><Form.Label className="small text-secondary">Search</Form.Label><div className="input-group"><span className="input-group-text bg-white"><Search size={16} /></span><Form.Control onChange={(event) => updateFilter('search', event.target.value)} placeholder="Search task or assignee" value={filters.search} /></div></Form.Group>
            </Col>
            <Col sm={4} md={2}>
              <Form.Label className="small text-secondary">Status</Form.Label>
              <Form.Select onChange={(event) => updateFilter('status', event.target.value)} value={filters.status}><option>All</option>{statuses.map((status) => <option key={status}>{status}</option>)}</Form.Select>
            </Col>
            <Col sm={4} md={2}>
              <Form.Label className="small text-secondary">Priority</Form.Label>
              <Form.Select onChange={(event) => updateFilter('priority', event.target.value)} value={filters.priority}><option>All</option>{priorities.map((priority) => <option key={priority}>{priority}</option>)}</Form.Select>
            </Col>
            <Col sm={4} md={2}>
              <Form.Label className="small text-secondary">Assignee</Form.Label>
              <Form.Select disabled={currentUser?.role === 'employee'} onChange={(event) => updateFilter('assignee', event.target.value)} value={filters.assignee}><option value="All">All</option>{taskAssignees.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</Form.Select>
            </Col>
          </Row>
        </Card.Body>
      </Card>

      <Card className="border-0 shadow-sm">
        <Card.Header className="d-flex align-items-center justify-content-between bg-white border-0 p-4 pb-2"><div><h2 className="h5 mb-1">Tasks</h2><p className="text-secondary small mb-0">{visibleTasks.length} task{visibleTasks.length === 1 ? '' : 's'} shown</p></div><ClipboardList className="text-secondary" size={20} /></Card.Header>
        <Card.Body className="p-0">
          {visibleTasks.length ? <div className="table-responsive"><Table className="mb-0 align-middle" hover><thead className="table-light"><tr><th className="ps-4">Task</th><th>Assignee</th><th>Priority</th><th>Due date</th><th>Status</th>{canManage && <th>Actions</th>}</tr></thead><tbody>{visibleTasks.map((task) => <tr key={task.id}><td className="ps-4"><div className="fw-semibold">{task.title}</div><div className="text-secondary small">{task.description}</div></td><td>{task.assigneeName}</td><td><Badge bg={priorityVariant(task.priority)} text={task.priority === 'Medium' ? 'dark' : undefined}>{task.priority}</Badge></td><td>{task.dueDate}</td><td>{canManage || (currentUser?.role === 'employee' && task.assigneeId === currentUser.id) ? <Form.Select aria-label={`Status for ${task.title}`} onChange={(event) => updateStatus(task.id, event.target.value)} size="sm" value={task.status}>{statuses.map((status) => <option key={status}>{status}</option>)}</Form.Select> : <Badge bg={statusVariant(task.status)}>{task.status}</Badge>}</td>{canManage && <td><div className="d-flex gap-2"><Button size="sm" variant="outline-primary" aria-label={`Edit ${task.title}`} onClick={() => openTask(task)}>Edit</Button><Button size="sm" variant="outline-danger" aria-label={`Delete ${task.title}`} onClick={() => { if (canManage) setDeletingTask(task); }}>Delete</Button></div></td>}</tr>)}</tbody></Table></div> : <Alert className="m-4" variant="light">No tasks match the selected filters.</Alert>}
        </Card.Body>
      </Card>

      <Modal onHide={() => setShowModal(false)} show={showModal && canManage} centered>
        <Form noValidate onSubmit={handleCreate}><Modal.Header closeButton><Modal.Title>{editingId ? 'Edit task' : 'Create and assign task'}</Modal.Title></Modal.Header><Modal.Body>
          <Form.Group className="mb-3" controlId="task-title"><Form.Label>Task title</Form.Label><Form.Control isInvalid={Boolean(errors.title)} onChange={(event) => updateField('title', event.target.value)} value={form.title} /><Form.Control.Feedback type="invalid">{errors.title}</Form.Control.Feedback></Form.Group>
          <Form.Group className="mb-3" controlId="task-description"><Form.Label>Description</Form.Label><Form.Control as="textarea" isInvalid={Boolean(errors.description)} onChange={(event) => updateField('description', event.target.value)} rows={3} value={form.description} /><Form.Control.Feedback type="invalid">{errors.description}</Form.Control.Feedback></Form.Group>
          <Row className="g-3"><Col sm={6}><Form.Group controlId="task-assignee"><Form.Label>Assign to</Form.Label><Form.Select isInvalid={Boolean(errors.assigneeId)} onChange={(event) => updateField('assigneeId', event.target.value)} value={form.assigneeId}><option value="">Select team member</option>{taskAssignees.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</Form.Select><Form.Control.Feedback type="invalid">{errors.assigneeId}</Form.Control.Feedback></Form.Group></Col><Col sm={6}><Form.Group controlId="task-priority"><Form.Label>Priority</Form.Label><Form.Select onChange={(event) => updateField('priority', event.target.value)} value={form.priority}>{priorities.map((priority) => <option key={priority}>{priority}</option>)}</Form.Select></Form.Group></Col></Row>
          <Form.Group className="mt-3" controlId="task-due-date"><Form.Label>Due date</Form.Label><Form.Control isInvalid={Boolean(errors.dueDate)} min={getTodayISO()} onChange={(event) => updateField('dueDate', event.target.value)} type="date" value={form.dueDate} /><Form.Control.Feedback type="invalid">{errors.dueDate}</Form.Control.Feedback></Form.Group>
        </Modal.Body><Modal.Footer><Button onClick={() => setShowModal(false)} variant="outline-secondary">Cancel</Button><Button disabled={isSaving} type="submit">{isSaving ? <><Spinner animation="border" size="sm" /> <span className="ms-2">Saving...</span></> : editingId ? 'Save changes' : 'Create task'}</Button></Modal.Footer></Form>
      </Modal>
      <Modal centered show={Boolean(deletingTask) && canManage} onHide={() => setDeletingTask(null)}>
        <Modal.Header closeButton><Modal.Title>Delete task?</Modal.Title></Modal.Header>
        <Modal.Body>Delete “{deletingTask?.title}”? This cannot be undone.</Modal.Body>
        <Modal.Footer><Button variant="outline-secondary" onClick={() => setDeletingTask(null)}>Cancel</Button><Button variant="danger" onClick={deleteTask}>Delete task</Button></Modal.Footer>
      </Modal>
    </>
  );
}
