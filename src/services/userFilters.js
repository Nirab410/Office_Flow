/**
 * userFilters.js — Reusable predicates over the managed user roster.
 *
 * The demo allows accounts to be disabled through more than one flag
 * (`active`, `isActive`, `status`). These helpers centralise the checks so the
 * task assignee picker and the service-request owner picker agree on who counts
 * as an active team member.
 */

/**
 * Return the users who can still be assigned work: accounts not disabled through
 * any of the three supported flags.
 *
 * @param {Array<Object>} users - Roster records.
 * @returns {Array<Object>} Only the active users.
 */
export function filterActiveUsers(users) {
  return users.filter((user) => user.active !== false && user.isActive !== false && user.status !== 'Inactive');
}
