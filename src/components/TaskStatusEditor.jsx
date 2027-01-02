import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Form, Spinner } from 'react-bootstrap';
import { ApiError } from '../services/apiClient.js';
import { taskApi, TASK_STATUS_LABELS } from '../services/taskApi.js';
import { statusVariant } from '../services/badgeVariants.js';

/** Display permissions help navigation; the server checks current roles and assignments again. */
export default function TaskStatusEditor({ task, user, onSaved, onCheckList, onUncertain }) {
  const [status, setStatus] = useState(task.status);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const manages = ['manager', 'admin'].includes(user.role);
  const canChange = manages || (user.role === 'employee' && task.status !== 'cancelled'
    && task.assignees.some(person => person.id.toLowerCase() === user.id.toLowerCase()));
  const label = TASK_STATUS_LABELS[task.status];
  if (!canChange) return <Badge bg={statusVariant(label)}>{label}</Badge>;

  async function save(event) {
    event.preventDefault();
    if (inFlight.current || status === task.status || error?.outcomeUnknown) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      await taskApi.updateTaskStatus(task.id, status, { expectedUserId: user.id });
      // The row may have disappeared after a filter change; its owner still needs fresh data.
      onSaved();
    } catch (cause) {
      const safe = cause instanceof ApiError ? cause
        : Object.assign(new ApiError('The status change could not be confirmed. Please refresh tasks.'), { outcomeUnknown: true });
      if (mounted.current) setError(safe);
      else if (safe.outcomeUnknown) onUncertain(safe);
    } finally {
      inFlight.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return <div style={{ minWidth: 180 }}>
    <Form onSubmit={save} className="d-flex gap-2">
      <Form.Select size="sm" aria-label={'Status for ' + task.title} value={status}
        disabled={saving || error?.outcomeUnknown} onChange={event => { setStatus(event.target.value); setError(null); }}>
        {Object.entries(TASK_STATUS_LABELS).filter(([value]) => manages || value !== 'cancelled')
          .map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </Form.Select>
      <Button size="sm" type="submit" aria-label={'Save status for ' + task.title}
        disabled={saving || status === task.status || error?.outcomeUnknown}>
        {saving ? <><Spinner size="sm" animation="border" aria-hidden="true" /><span className="visually-hidden">Saving</span></> : 'Save'}
      </Button>
    </Form>
    {error && <Alert role="alert" variant="danger" className="small mt-2 mb-0 p-2">
      <p className="mb-1">{error.fieldErrors?.status || error.message}</p>
      {error.outcomeUnknown ? <Button size="sm" variant="link" onClick={onCheckList}>Check task list</Button>
        : error.status === 401 && <a href="/login">Sign in again</a>}
    </Alert>}
  </div>;
}
