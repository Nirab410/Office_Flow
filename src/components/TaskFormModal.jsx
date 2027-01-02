import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Col, Form, Modal, Row, Spinner } from 'react-bootstrap';
import { ApiError } from '../services/apiClient.js';
import { TASK_PRIORITY_LABELS, taskApi } from '../services/taskApi.js';
import { useTaskAssignees } from '../services/useTaskAssignees.js';
import { isCalendarDate, officeToday } from '../services/officeDate.js';

/** Shared creation/editing fields keep validation and assignment navigation consistent. */
export default function TaskFormModal({ userId, initialTask, onHide, onSaved, onCheckList, onReload }) {
  const editing = Boolean(initialTask);
  const picker = useTaskAssignees();
  const currentAssignees = initialTask?.assignees ?? [];
  const [form, setForm] = useState(() => ({ title: initialTask?.title ?? '', description: initialTask?.description ?? '',
    assigneeId: currentAssignees[0]?.id ?? '', priority: initialTask?.priority ?? 'medium', dueDate: initialTask?.dueDate ?? '',
    ...(editing ? { replaceAssigneeId: '' } : {}) }));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [outcomeUnknown, setOutcomeUnknown] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  function update(field, value) {
    setForm(previous => ({ ...previous, [field]: value }));
    setErrors(previous => ({ ...previous, [field]: '', form: '' }));
  }
  function close() { if (!inFlight.current) onHide(); }
  function reloadPeople() { update('assigneeId', ''); picker.reload(); }
  const people = [...currentAssignees.filter(person => !picker.people.some(candidate => candidate.id === person.id)), ...picker.people];

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || outcomeUnknown || errors.reloadTask || errors.notFound) return;
    const next = {};
    if (!form.title.trim()) next.title = 'Task title is required.';
    else if (Array.from(form.title.trim()).length > 200) next.title = 'Use at most 200 characters.';
    if (!form.description.trim()) next.description = 'Description is required.';
    else if (Array.from(form.description.trim()).length > 5000) next.description = 'Use at most 5000 characters.';
    if (picker.loading || picker.error || !people.some(person => person.id === form.assigneeId)) {
      next.assigneeId = 'Select an active team member from the loaded list.';
    }
    if (editing && currentAssignees.length > 1
      && !currentAssignees.some(person => person.id === form.assigneeId) && !form.replaceAssigneeId) {
      next.replaceAssigneeId = 'Choose the current assignee to replace. Other assignees will be kept.';
    }
    if (!Object.hasOwn(TASK_PRIORITY_LABELS, form.priority)) next.priority = 'Choose a valid priority.';
    if (!isCalendarDate(form.dueDate)) next.dueDate = 'Enter a valid due date.';
    else if (form.dueDate < officeToday() && form.dueDate !== initialTask?.dueDate) next.dueDate = 'Due date cannot be in the past.';
    if (Object.keys(next).length) { setErrors(next); return; }

    inFlight.current = true;
    setSaving(true);
    setErrors({});
    try {
      const input = { ...form, title: form.title.trim(), description: form.description.trim() };
      const task = editing ? await taskApi.updateTask(initialTask.id, input, { expectedUserId: userId })
        : await taskApi.createTask(input, { expectedUserId: userId });
      if (mounted.current) onSaved(task);
    } catch (error) {
      if (!mounted.current) return;
      const fields = error instanceof ApiError ? error.fieldErrors : {};
      const uncertain = error.outcomeUnknown === true;
      setOutcomeUnknown(uncertain);
      setErrors({ ...Object.fromEntries(Object.entries(fields).filter(([field]) => Object.hasOwn(form, field))), signIn: error.status === 401,
        reloadTask: editing && error.status === 409, notFound: editing && error.status === 404,
        form: uncertain ? 'We could not confirm whether this task was saved. Check the task list before submitting it again.'
          : error instanceof ApiError ? error.message : 'Saving the task failed. Please try again.' });
    } finally {
      inFlight.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  const canSubmit = !saving && !outcomeUnknown && !errors.reloadTask && !errors.notFound && !picker.loading && !picker.error && people.length > 0;
  return <Modal show centered aria-labelledby="create-task-heading" onHide={close} backdrop={saving ? 'static' : true} keyboard={!saving}>
    <Form noValidate onSubmit={submit}>
      <Modal.Header closeButton={!saving}><Modal.Title id="create-task-heading">{editing ? 'Edit task' : 'Create and assign task'}</Modal.Title></Modal.Header>
      <Modal.Body>
        {errors.form && <Alert variant="danger">{errors.form}
          {outcomeUnknown && <div className="mt-2"><Button onClick={onCheckList}>Check task list</Button></div>}
          {errors.signIn && <div className="mt-2"><a href="/login" className="btn btn-primary">Sign in again</a></div>}
          {errors.reloadTask && <div className="mt-2"><p>Reload the task and review its current assignments before saving again.</p><Button onClick={onReload}>Reload task</Button></div>}
          {errors.notFound && <div className="mt-2"><Button onClick={onCheckList}>Check task list</Button></div>}
        </Alert>}
        <fieldset disabled={saving || outcomeUnknown}>
          <Form.Group className="mb-3" controlId="create-task-title">
            <Form.Label>Task title</Form.Label>
            <Form.Control autoFocus maxLength={400} value={form.title} isInvalid={Boolean(errors.title)} onChange={event => update('title', event.target.value)} />
            <Form.Control.Feedback type="invalid">{errors.title}</Form.Control.Feedback>
          </Form.Group>
          <Form.Group className="mb-3" controlId="create-task-description">
            <Form.Label>Description</Form.Label>
            <Form.Control as="textarea" rows={3} maxLength={10000} value={form.description} isInvalid={Boolean(errors.description)} onChange={event => update('description', event.target.value)} />
            <Form.Control.Feedback type="invalid">{errors.description}</Form.Control.Feedback>
          </Form.Group>
          <Form.Group className="mb-3" controlId="create-task-search">
            <Form.Label>Find team member</Form.Label>
            <Form.Control type="search" placeholder="Search by name" maxLength={400} value={picker.search} onChange={event => {
              update('assigneeId', ''); picker.setSearch(event.target.value);
            }} />
          </Form.Group>
          {picker.loading && <p role="status" className="small text-secondary">Loading team members...</p>}
          {picker.error && <Alert variant="warning">
            <p>{picker.error instanceof ApiError ? picker.error.message : 'Team members could not be loaded.'}</p>
            {picker.error.status === 401 ? <a className="btn btn-primary" href="/login">Sign in again</a>
              : <Button size="sm" onClick={reloadPeople}>Try team members again</Button>}
          </Alert>}
          {!picker.loading && !picker.error && picker.people.length === 0 && <Alert variant="info">
            {picker.search.trim() ? 'No active team members match this search.'
              : 'No active team members are available. Ask an administrator to complete team member setup.'}
          </Alert>}
          <Row className="g-3">
            <Col sm={7}><Form.Group controlId="create-task-assignee">
              <Form.Label>Assign to</Form.Label>
              <Form.Select value={form.assigneeId} isInvalid={Boolean(errors.assigneeId)} disabled={picker.loading || Boolean(picker.error)} onChange={event => update('assigneeId', event.target.value)}>
                <option value="">Select team member</option>
                {people.map(person => <option key={person.id} value={person.id}>{person.name}{editing && currentAssignees.some(value => value.id === person.id) ? ' (currently assigned)' : ''}</option>)}
              </Form.Select>
              <Form.Control.Feedback type="invalid">{errors.assigneeId}</Form.Control.Feedback>
            </Form.Group></Col>
            <Col sm={5}><Form.Group controlId="create-task-priority">
              <Form.Label>Priority</Form.Label>
              <Form.Select value={form.priority} onChange={event => update('priority', event.target.value)} isInvalid={Boolean(errors.priority)}>
                {Object.entries(TASK_PRIORITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Form.Select>
              <Form.Control.Feedback type="invalid">{errors.priority}</Form.Control.Feedback>
            </Form.Group></Col>
          </Row>
          {editing && currentAssignees.length > 1 && <Form.Group className="mt-3" controlId="edit-task-replacement">
            <Form.Label>Replace which assignee?</Form.Label>
            <Form.Select value={form.replaceAssigneeId} isInvalid={Boolean(errors.replaceAssigneeId)} onChange={event => update('replaceAssigneeId', event.target.value)}>
              <option value="">Keep current assignees</option>
              {currentAssignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            </Form.Select>
            <Form.Text>When selecting someone new, choose one existing assignee to replace. Other assignees stay assigned.</Form.Text>
            <Form.Control.Feedback type="invalid">{errors.replaceAssigneeId}</Form.Control.Feedback>
          </Form.Group>}
          {editing && <p className="small text-secondary mt-2">Assignee availability is checked again when saving. Status is changed separately in the task list.</p>}
          {picker.hasMore && <Button size="sm" variant="link" className="px-0 mt-2" onClick={picker.loadMore}>Load more team members</Button>}
          <Form.Group className="mt-3" controlId="create-task-due-date">
            <Form.Label>Due date</Form.Label>
            <Form.Control type="date" min={editing && initialTask.dueDate < officeToday() ? undefined : officeToday()} value={form.dueDate} isInvalid={Boolean(errors.dueDate)} onChange={event => update('dueDate', event.target.value)} />
            {editing && initialTask.dueDate && initialTask.dueDate < officeToday() && <Form.Text>The existing overdue date can be kept. A different date must be today or later.</Form.Text>}
            <Form.Control.Feedback type="invalid">{errors.dueDate}</Form.Control.Feedback>
          </Form.Group>
        </fieldset>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" disabled={saving} onClick={close}>{outcomeUnknown ? 'Close' : 'Cancel'}</Button>
        <Button disabled={!canSubmit} type="submit">{saving ? <><Spinner animation="border" size="sm" aria-hidden="true" /> Saving task...</> : editing ? 'Save changes' : 'Create and assign'}</Button>
      </Modal.Footer>
    </Form>
  </Modal>;
}
