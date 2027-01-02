/**
 * badgeVariants.js — Shared Bootstrap badge-tone lookups.
 *
 * Maps domain status/priority strings to the Bootstrap contextual variant names
 * used by feature pages. Centralising the maps keeps every badge visually
 * consistent and removes the duplicated variant logic that previously lived in
 * each page component. Unrecognised values always fall back to 'secondary'.
 */

/**
 * Resolve the Bootstrap badge variant for a record status.
 *
 * Covers every status string used across the workspace: task, leave, equipment,
 * document and service-request lifecycles. Read-only lookup — no side effects.
 *
 * @param {string} status - Status value (e.g. 'Pending', 'Approved', 'To Do').
 * @returns {string} Bootstrap variant name, 'secondary' when unrecognised.
 */
export function statusVariant(status) {
  return {
    'To Do': 'secondary',
    'In Progress': 'primary',
    Completed: 'success',
    Cancelled: 'secondary',
    Pending: 'warning',
    Approved: 'success',
    Rejected: 'danger',
    Returned: 'secondary',
    Open: 'danger',
    Resolved: 'success',
  }[status] ?? 'secondary';
}

/**
 * Resolve the Bootstrap badge variant for a task priority.
 *
 * @param {string} priority - Priority value ('Low' | 'Medium' | 'High').
 * @returns {string} Bootstrap variant name, 'secondary' when unrecognised.
 */
export function priorityVariant(priority) {
  return { Low: 'success', Medium: 'warning', High: 'danger', Urgent: 'danger' }[priority] ?? 'secondary';
}
