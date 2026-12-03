/**
 * useDemoState.js — localStorage-backed state hook for the demo collections.
 *
 * Persists each collection under an `officeflow:<key>` key, keeps every mounted
 * consumer (and other browser tabs) in sync via a custom + `storage` event, and
 * falls back to in-memory state when browser storage is unavailable or full.
 * This is presentation-only state; real persistence belongs to the REST API.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

// Name of the in-page CustomEvent used to broadcast mutations to other consumers.
const CHANGE_EVENT = 'officeflow:state-change';

/**
 * Check that a stored value is shape-compatible with its seed value.
 *
 * Arrays must pair with arrays; everything else must be a non-array value of
 * the same primitive type. Guards against corrupt/hand-edited storage.
 *
 * @param {*} value - Value read from storage.
 * @param {*} fallback - Seed value defining the expected shape.
 * @returns {boolean} `true` when `value` is safe to use.
 */
function validShape(value, fallback) {
  return Array.isArray(fallback) ? Array.isArray(value)
    : value !== null && typeof value === typeof fallback && !Array.isArray(value);
}

/**
 * Read and validate a stored collection/settings value.
 *
 * @param {string} key - Fully-qualified storage key.
 * @param {*} fallback - Seed value used when storage is empty/invalid.
 * @returns {*} The stored value, or `fallback`.
 */
function read(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return validShape(value, fallback) ? value : fallback;
  } catch { return fallback; }
}

/**
 * Persist a value and broadcast the change to other consumers.
 *
 * When `requirePersistence` is set (attachments/receipts), a storage failure is
 * re-thrown so the caller can report it instead of pretending data was saved;
 * otherwise the failure is swallowed and the demo continues in memory.
 *
 * @param {string} key - Fully-qualified storage key.
 * @param {*} value - Value to serialise.
 * @param {boolean} [requirePersistence=false] - Throw instead of degrading.
 * @returns {boolean} Whether the write reached storage.
 */
function persist(key, value, requirePersistence = false) {
  let persisted = true;
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {
    if (requirePersistence) throw new Error('Browser storage is full or unavailable. Download or remove old files and try again.');
    persisted = false;
    // Keep the demo usable in memory when storage is unavailable or full.
  }
  // Always notify consumers, even on a failed write, so the UI stays consistent.
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { key, value, persisted } }));
  return persisted;
}

// Collections whose mutations should be recorded in the activity feed.
const trackedKeys = new Set(['tasks', 'leaves', 'bookings', 'equipment', 'equipment-requests', 'equipmentRequests', 'service-requests', 'serviceRequests', 'documents', 'expenses', 'shifts', 'shiftSwaps', 'users', 'rooms']);

/**
 * Append an activity entry for every record created, updated or deleted.
 *
 * Only tracked collections are recorded. Owner/title are inferred from the
 * conventional field names used across the modules so the feed stays generic.
 *
 * @param {string} key - Collection key (without the `officeflow:` prefix).
 * @param {*} before - Collection value before the mutation.
 * @param {*} after - Collection value after the mutation.
 * @returns {void}
 */
function recordActivity(key, before, after) {
  if (!trackedKeys.has(key) || !Array.isArray(after)) return;
  const previous = new Map((Array.isArray(before) ? before : []).map((item) => [item.id, item]));
  // Records whose serialised value differs from the previous snapshot.
  const changes = after.filter((item) => JSON.stringify(previous.get(item.id)) !== JSON.stringify(item));
  // Records that existed before but are gone from the new collection.
  const removed = (Array.isArray(before) ? before : []).filter((item) => !after.some((next) => next.id === item.id));
  const entries = [...changes, ...removed].map((item) => ({
    id: crypto.randomUUID(), entityId: item.id, module: key,
    ownerId: item.employeeId ?? item.requestedById ?? item.submittedById ?? item.bookedById ?? item.assigneeId ?? item.userId ?? item.id,
    title: item.title ?? item.subject ?? item.name ?? item.equipmentName ?? item.roomName ?? item.type ?? item.category ?? 'Record',
    status: removed.includes(item) ? 'Deleted' : item.status ?? (previous.has(item.id) ? 'Updated' : 'Created'),
    createdAt: new Date().toISOString(),
  }));
  // Newest first, capped at 150 entries so storage usage stays bounded.
  if (entries.length) persist('officeflow:activity', [...entries, ...read('officeflow:activity', [])].slice(0, 150));
}

/**
 * Subscribe to a persisted demo collection or settings object.
 *
 * Restores the value from localStorage on mount, persists every update, and
 * re-syncs when the same key changes in another consumer or tab. Falls back to
 * in-memory state when storage is blocked or full.
 *
 * Presentation data only; real authorization belongs on the future REST API.
 *
 * @param {string} key - Collection/settings key (prefixed internally).
 * @param {*} initialValue - Seed value used on first run or invalid storage.
 * @param {{ requirePersistence?: boolean }} [options] - Set `requirePersistence`
 *   for attachment collections that must fail loudly when storage is full.
 * @returns {[*, (updater: * | Function) => void]} Tuple of current value and updater.
 */
export function useDemoState(key, initialValue, { requirePersistence = false } = {}) {
  const storageKey = `officeflow:${key}`;
  const initial = useRef(initialValue);
  const [value, setValue] = useState(() => read(storageKey, initial.current));
  // Refs mirror the latest value/flush state so callbacks stay referentially stable.
  const current = useRef(value);
  const unsaved = useRef(false);

  // Keep every consumer (and other tabs) in sync, and seed storage on mount.
  useEffect(() => {
    const receive = (event) => {
      // Ignore events aimed at other collections.
      if (event.type === CHANGE_EVENT && event.detail.key !== storageKey) return;
      if (event.type === 'storage' && event.key !== null && event.key !== storageKey) return;
      const next = event.type === CHANGE_EVENT ? event.detail.value : read(storageKey, initial.current);
      if (!validShape(next, initial.current)) return;
      current.current = next;
      // A custom event states directly whether the write persisted; a cross-tab
      // storage event can only fire after a successful write.
      unsaved.current = event.type === CHANGE_EVENT && !event.detail.persisted;
      setValue(next);
    };
    window.addEventListener(CHANGE_EVENT, receive);
    window.addEventListener('storage', receive);
    // Re-read on mount so a remount picks up anything changed while unmounted.
    const next = read(storageKey, initial.current);
    current.current = next;
    setValue(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Memory fallback. */ }
    return () => {
      window.removeEventListener(CHANGE_EVENT, receive);
      window.removeEventListener('storage', receive);
    };
  }, [storageKey]);

  const update = useCallback((updater) => {
    // When the previous write did not persist, build on the in-memory ref rather
    // than re-reading stale storage, so consecutive edits are not lost.
    const before = unsaved.current ? current.current : read(storageKey, current.current);
    const next = typeof updater === 'function' ? updater(before) : updater;
    const persisted = persist(storageKey, next, requirePersistence);
    unsaved.current = !persisted;
    current.current = next;
    setValue(next);
    recordActivity(key, before, next);
  }, [storageKey, key, requirePersistence]);

  return [value, update];
}

