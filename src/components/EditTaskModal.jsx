import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Spinner } from 'react-bootstrap';
import { ApiError } from '../services/apiClient.js';
import { taskApi } from '../services/taskApi.js';
import TaskFormModal from './TaskFormModal.jsx';

/** Read the latest task before opening editable fields; discard obsolete reads. */
export default function EditTaskModal({ taskId, userId, onHide, onSaved, onCheckList }) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    taskApi.getTask(taskId, { signal: controller.signal })
      .then(task => { if (active) setResult({ task, taskId, retry }); })
      .catch(error => { if (active && error?.name !== 'AbortError') setResult({ error, taskId, retry }); });
    return () => { active = false; controller.abort(); };
  }, [taskId, retry]);
  const current = result?.taskId === taskId && result.retry === retry ? result : null;
  if (current?.task) return <TaskFormModal key={taskId + ':' + retry} userId={userId} initialTask={current.task}
    onHide={onHide} onSaved={onSaved} onCheckList={onCheckList} onReload={() => setRetry(value => value + 1)} />;
  return <Modal show centered aria-labelledby="edit-task-loading-heading" onHide={onHide}>
    <Modal.Header closeButton><Modal.Title id="edit-task-loading-heading">Edit task</Modal.Title></Modal.Header>
    <Modal.Body>
      {!current ? <div role="status"><Spinner size="sm" animation="border" aria-hidden="true" /> Loading task...</div>
        : <Alert variant="danger"><p>{current.error instanceof ApiError ? current.error.message : 'The task could not be loaded.'}</p>
          {current.error?.status === 401 ? <a href="/login">Sign in again</a>
            : current.error?.status === 404 ? <Button onClick={onCheckList}>Check task list</Button>
              : <Button onClick={() => setRetry(value => value + 1)}>Try task again</Button>}
        </Alert>}
    </Modal.Body>
    <Modal.Footer><Button variant="outline-secondary" onClick={onHide}>Cancel</Button></Modal.Footer>
  </Modal>;
}
