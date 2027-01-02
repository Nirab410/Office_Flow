import { ApiError, createApiClient } from './apiClient.js';
import { authApi } from './authApi.js';
import { isCalendarDate } from './officeDate.js';

export const LEAVE_STATUS_LABELS = Object.freeze({ pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' });
const isId = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const isRequestId = value => Number.isInteger(value) && value > 0 && value <= 2147483647;
const invalid = () => new ApiError('We could not read the leave information. Please try again.', { code: 'INVALID_RESPONSE' });
function notAborted(signal) { if (signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError'); }

function readLeavePage(result, limit, beforeId) {
  const { leaves, pagination } = result ?? {};
  if (!Array.isArray(leaves) || pagination?.limit !== limit || leaves.length > limit
    || typeof pagination.hasMore !== 'boolean'
    || (pagination.hasMore ? leaves.length !== limit || pagination.nextBeforeId !== leaves.at(-1)?.id
      : pagination.nextBeforeId !== null)) throw invalid();
  let previous = beforeId ?? Infinity;
  const page = leaves.map(leave => {
    if (!isRequestId(leave?.id) || leave.id >= previous || !isId(leave.employeeUserId)
      || typeof leave.employeeName !== 'string' || !leave.employeeName.trim()
      || typeof leave.type !== 'string' || !leave.type.trim() || typeof leave.reason !== 'string'
      || !Object.hasOwn(LEAVE_STATUS_LABELS, leave.status)
      || !isCalendarDate(leave.startDate) || !isCalendarDate(leave.endDate) || leave.endDate < leave.startDate
      || !Number.isInteger(leave.days) || leave.days !== (Date.parse(leave.endDate + 'T00:00:00Z') - Date.parse(leave.startDate + 'T00:00:00Z')) / 86_400_000 + 1
      || (leave.reviewedBy !== null && !isId(leave.reviewedBy))
      || (leave.reviewedAt !== null && (typeof leave.reviewedAt !== 'string' || !Number.isFinite(Date.parse(leave.reviewedAt))))) throw invalid();
    previous = leave.id;
    return { id: leave.id, employeeUserId: leave.employeeUserId, employeeName: leave.employeeName,
      type: leave.type, startDate: leave.startDate, endDate: leave.endDate, reason: leave.reason,
      status: leave.status, days: leave.days, reviewedBy: leave.reviewedBy, reviewedAt: leave.reviewedAt };
  });
  return { leaves: page, pagination: { limit, hasMore: pagination.hasMore, nextBeforeId: pagination.nextBeforeId } };
}

function readBalances(result, year, expectedUserId) {
  if (!isId(result?.employeeUserId) || result.year !== year || (expectedUserId && result.employeeUserId !== expectedUserId)
    || !Array.isArray(result.balances)) throw invalid();
  const amount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER / 100;
  const labels = new Set();
  const balances = result.balances.map(row => {
    if (typeof row?.type !== 'string' || !row.type.trim() || labels.has(row.type)
      || typeof row.quotaExempt !== 'boolean' || row.quotaExempt !== (row.type === 'Unpaid Leave')
      || !amount(row.usedDays) || (row.quotaExempt ? row.totalDays !== null || row.remainingDays !== null
        : !amount(row.totalDays) || !amount(row.remainingDays))) throw invalid();
    labels.add(row.type);
    return { type: row.type, quotaExempt: row.quotaExempt, totalDays: row.totalDays, usedDays: row.usedDays, remainingDays: row.remainingDays };
  });
  return { employeeUserId: result.employeeUserId, year: result.year, balances };
}

export function createLeaveApi({ client = createApiClient('/api'), authentication = authApi } = {}) {
  async function request(path, signal) {
    notAborted(signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    try { return await client.get(path, { signal: controller.signal }); }
    catch (error) {
      if (timedOut && !signal?.aborted) throw new ApiError('Loading leave information took too long. Please try again.', { code: 'TIMEOUT' });
      throw error;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  async function read(path, signal) {
    try { return await request(path, signal); }
    catch (error) {
      notAborted(signal);
      if (error.status !== 401) throw error;
      const user = await authentication.loadSession();
      notAborted(signal);
      if (!user) throw new ApiError('Your session has ended. Please sign in again.', { status: 401, code: 'UNAUTHENTICATED' });
      return request(path, signal);
    }
  }
  return {
    async listLeaves(filters = {}, { signal } = {}) {
      const limit = filters.limit ?? 20;
      const query = new URLSearchParams({ limit: String(limit) });
      for (const field of ['status', 'type', 'employeeUserId', 'beforeId']) {
        const value = filters[field];
        if (value !== undefined && value !== null && value !== '' && value !== 'All') query.set(field, String(value));
      }
      const result = await read('/leaves?' + query, signal);
      notAborted(signal);
      return readLeavePage(result, limit, filters.beforeId);
    },
    async getMyBalances(year, { signal, expectedUserId } = {}) {
      if (!Number.isInteger(year) || year < 1 || year > 9999) throw new ApiError('Enter a calendar year from 1 to 9999.', { status: 400, code: 'VALIDATION_ERROR' });
      const result = await read('/leaves/balances?' + new URLSearchParams({ year: String(year) }), signal);
      notAborted(signal);
      return readBalances(result, year, expectedUserId);
    },
  };
}

export const leaveApi = createLeaveApi();
