/**
 * useOfficeData.js — Workspace data selectors for the dashboard and navbar.
 *
 * Aggregates every demo collection (and the workspace settings) into one
 * read-only snapshot for pages that need a cross-module view, and derives the
 * unified activity/notification feed from the records plus recorded mutations.
 */
import { useDemoState } from './useDemoState.js';
import {
  initialBookings,
  initialDocuments,
  initialEquipment,
  initialEquipmentRequests,
  initialLeaves,
  initialRooms,
  initialServiceRequests,
  initialTasks,
  demoUsers,
} from './mockData.js';

/** Default workspace policies; merged over any persisted overrides. */
export const defaultSettings = { annualLeave: 18, sickLeave: 10, casualLeave: 12, workingStart: '09:00', workingEnd: '17:00', announcement: '' };

/**
 * Read every demo collection and the resolved workspace settings.
 *
 * Subscribes to each key via useDemoState, so the returned snapshot re-renders
 * whenever any collection changes elsewhere in the app.
 *
 * @returns {Object} Collections plus a settings object merged over the defaults.
 */
export function useOfficeData() {
  const [users] = useDemoState('users', demoUsers);
  const [tasks] = useDemoState('tasks', initialTasks);
  const [leaves] = useDemoState('leaves', initialLeaves);
  const [rooms] = useDemoState('rooms', initialRooms);
  const [bookings] = useDemoState('bookings', initialBookings);
  const [equipment] = useDemoState('equipment', initialEquipment);
  const [equipmentRequests] = useDemoState('equipment-requests', initialEquipmentRequests);
  const [serviceRequests] = useDemoState('service-requests', initialServiceRequests);
  const [documents] = useDemoState('documents', initialDocuments);
  const [expenses] = useDemoState('expenses', []);
  const [activity] = useDemoState('activity', []);
  const [settings] = useDemoState('settings', defaultSettings);
  return { users, tasks, leaves, rooms, bookings, equipment, equipmentRequests, serviceRequests, documents, expenses, activity, settings: { ...defaultSettings, ...settings } };
}

/** Human-readable labels for each module in the activity feed. */
const moduleLabels = { tasks: 'Task', leaves: 'Leave', bookings: 'Booking', equipment: 'Equipment', 'equipment-requests': 'Equipment request', 'service-requests': 'Service request', documents: 'Document', expenses: 'Expense', users: 'User', rooms: 'Room', shifts: 'Shift', shiftSwaps: 'Shift swap' };

/**
 * Build the unified, permission-scoped activity/notification feed.
 *
 * Combines recorded mutations (`data.activity`) with synthetic events derived
 * from current records, de-duplicating so a mutated record is not shown twice,
 * filters by the viewer's role/ownership, and sorts newest first.
 *
 * @param {Object} data - Snapshot from useOfficeData().
 * @param {{ id: string, role: string } | null} user - Current viewer.
 * @returns {Array<Object>} Feed entries with `type`, `time` and `user` resolved.
 */
export function getOfficeEvents(data, user) {
  // Non-employees see the whole workspace; employees only their own records.
  const all = user && user.role !== 'employee';
  const recordEvents = [
    ...data.tasks.map((x) => ({ ...x, module: 'tasks', title: x.title, ownerId: x.assigneeId, user: x.assigneeName })),
    ...data.leaves.map((x) => ({ ...x, module: 'leaves', title: x.type, ownerId: x.employeeId, user: x.employeeName })),
    ...data.bookings.map((x) => ({ ...x, module: 'bookings', title: x.purpose, ownerId: x.bookedById, user: x.bookedBy, status: 'Reserved' })),
    ...data.equipmentRequests.map((x) => ({ ...x, module: 'equipment-requests', title: x.equipmentName, ownerId: x.requestedById, user: x.requestedBy })),
    ...data.serviceRequests.map((x) => ({ ...x, module: 'service-requests', title: x.subject, ownerId: x.requestedById, user: x.requestedBy })),
    ...data.documents.map((x) => ({ ...x, module: 'documents', title: x.title, ownerId: x.submittedById, user: x.submittedBy })),
    ...data.expenses.map((x) => ({ ...x, module: 'expenses', title: x.title ?? x.description ?? x.category, ownerId: x.employeeId ?? x.submittedById ?? x.requestedById, user: x.employeeName ?? x.submittedBy })),
  ];
  // Mutation events already cover these records, so skip their synthetic twin.
  const changed = new Set(data.activity.map((event) => `${event.module}:${event.entityId}`));
  return [...data.activity, ...recordEvents.filter((event) => !changed.has(`${event.module}:${event.id}`))]
    // Scope each module to what the viewer is allowed to see.
    .filter((event) => {
      if (!user) return false;
      if (event.module === 'expenses') return event.ownerId === user.id || ['manager', 'admin'].includes(user.role);
      if (event.module === 'users') return event.ownerId === user.id || user.role === 'admin';
      return all || event.ownerId === user.id;
    })
    // Normalise id/type/time/user so the feed renders uniformly.
    .map((event) => ({ ...event,
      id: event.entityId ? event.id : `${event.module}:${event.id}:${event.status}`,
      type: moduleLabels[event.module] ?? event.module,
      time: event.createdAt ?? event.submittedAt ?? event.date ?? event.startDate ?? '',
      user: event.user ?? data.users.find((person) => person.id === event.ownerId)?.name ?? 'Workspace',
    }))
    .sort((a, b) => Number(Boolean(b.entityId)) - Number(Boolean(a.entityId)) || b.time.localeCompare(a.time));
}
