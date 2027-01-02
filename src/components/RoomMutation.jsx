import { useEffect, useRef, useState } from 'react';
import { Alert, Button } from 'react-bootstrap';
import { ApiError } from '../services/apiClient.js';

/** A sent write is never cancelled/replayed by closing a dialog or changing accounts. */
export function useRoomMutation({ onSaved, onCheckList, refreshStatuses = [] }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const inFlight = useRef(false), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const mustCheck = error?.outcomeUnknown === true || refreshStatuses.includes(error?.status);
  return { saving, error, mustCheck,
    clearError() { if (!mustCheck) setError(null); },
    close(onHide) { if (!inFlight.current) { if (mustCheck) onCheckList(); else onHide(); } },
    async run(operation) {
      if (inFlight.current || mustCheck) return;
      inFlight.current = true; setSaving(true); setError(null);
      try { const result = await operation(); if (mounted.current) onSaved(result); }
      catch (cause) {
        if (mounted.current) setError(cause instanceof ApiError ? cause
          : Object.assign(new ApiError('The change could not be confirmed. Please refresh rooms and reservations.'), { outcomeUnknown: true }));
      } finally { inFlight.current = false; if (mounted.current) setSaving(false); }
    },
  };
}

export function RoomMutationError({ mutation, onCheckList }) {
  const error = mutation.error;
  if (!error) return null;
  return <Alert variant="danger">
    <p>{error.outcomeUnknown ? 'We could not confirm whether the change was saved. Refresh rooms and reservations before trying again.' : error.fieldErrors.form || error.message}</p>
    {mutation.mustCheck && <Button size="sm" onClick={onCheckList}>Refresh rooms and reservations</Button>}
    {error.status === 401 && <a className="btn btn-primary btn-sm" href="/login">Sign in again</a>}
  </Alert>;
}
