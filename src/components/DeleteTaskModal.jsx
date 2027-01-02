import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal, Spinner } from 'react-bootstrap';
import { ApiError } from '../services/apiClient.js';
import { taskApi } from '../services/taskApi.js';

export default function DeleteTaskModal({ task, userId, onHide, onDeleted, onCheckList }) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const mustCheckList = error?.outcomeUnknown || error?.status === 404;
  function close() {
    if (inFlight.current) return;
    if (mustCheckList) onCheckList();
    else onHide();
  }

  async function remove() {
    if (inFlight.current || mustCheckList) return;
    inFlight.current = true;
    setDeleting(true);
    setError(null);
    try {
      const result = await taskApi.deleteTask(task.id, { expectedUserId: userId });
      if (mounted.current) onDeleted(result);
    } catch (cause) {
      if (!mounted.current) return;
      const safe = cause instanceof ApiError ? cause
        : Object.assign(new ApiError('The deletion could not be confirmed. Please check the task list.'), { outcomeUnknown: true });
      setError(safe);
    } finally {
      inFlight.current = false;
      if (mounted.current) setDeleting(false);
    }
  }

  return <Modal show centered aria-labelledby="delete-task-heading" onHide={close}
    backdrop={deleting ? 'static' : true} keyboard={!deleting}>
    <Modal.Header closeButton={!deleting}><Modal.Title id="delete-task-heading">Delete task</Modal.Title></Modal.Header>
    <Modal.Body>
      <p>Delete <strong>{task.title}</strong>?</p>
      <p className="text-secondary mb-0">This permanently removes the task, its assignments and comments. This action cannot be undone.</p>
      {error && <Alert variant="danger" className="mt-3 mb-0">
        <p className="mb-1">{error.outcomeUnknown
          ? 'We could not confirm whether this task was deleted. Check the task list before trying again.' : error.message}</p>
        {mustCheckList && <Button size="sm" onClick={onCheckList}>Check task list</Button>}
        {error.status === 401 && <a className="btn btn-primary btn-sm" href="/login">Sign in again</a>}
      </Alert>}
    </Modal.Body>
    <Modal.Footer>
      <Button variant="outline-secondary" disabled={deleting} onClick={close}>{mustCheckList ? 'Close and refresh' : 'Cancel'}</Button>
      <Button variant="danger" disabled={deleting || mustCheckList} onClick={remove}>
        {deleting ? <><Spinner size="sm" animation="border" aria-hidden="true" /> Deleting task...</> : 'Delete permanently'}
      </Button>
    </Modal.Footer>
  </Modal>;
}
