/**
 * leaveBalances.js — Leave-usage maths shared by the dashboard and leave page.
 *
 * Balances are derived from approved leave records only. Static "days" values
 * stored on a request are never summed directly, so a record can never be
 * counted twice and balances always agree across pages.
 */
import { calculateInclusiveDays } from './mockData.js';

/**
 * Count how many days of a leave request fall inside a given calendar year.
 *
 * Clips the request's date range to Jan 1 – Dec 31 of `year`; requests that do
 * not intersect the year contribute 0.
 *
 * @param {{ startDate: string, endDate: string }} leave - Leave record (ISO dates).
 * @param {number} year - Calendar year to measure against.
 * @returns {number} Inclusive day count within the year (0 when out of range).
 */
export function daysInYear(leave, year) {
  const start = leave.startDate > `${year}-01-01` ? leave.startDate : `${year}-01-01`;
  const end = leave.endDate < `${year}-12-31` ? leave.endDate : `${year}-12-31`;
  return start <= end ? calculateInclusiveDays(start, end) : 0;
}

/**
 * Total approved days an employee has used for one leave type in a year.
 *
 * Approved requests are the source of truth; never subtract static demo usage.
 *
 * @param {Array<Object>} leaves - All leave records.
 * @param {string} employeeId - Employee whose usage to total.
 * @param {string} type - Leave type label (e.g. 'Annual Leave').
 * @param {number} year - Calendar year to total within.
 * @returns {number} Sum of approved days in that year.
 */
export function approvedDays(leaves, employeeId, type, year) {
  return leaves.filter((leave) => leave.employeeId === employeeId && leave.type === type && leave.status === 'Approved')
    .reduce((sum, leave) => sum + daysInYear(leave, year), 0);
}
