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
  async function request(path, signal, { method = 'GET', body } = {}) {
    notAborted(signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    try {
      if (method === 'POST') return await client.post(path, body, { signal: controller.signal });
      if (method === 'PATCH') return await client.patch(path, body, { signal: controller.signal });
      return await client.get(path, { signal: controller.signal });
    }
    catch (error) {
      if (timedOut && !signal?.aborted) throw new ApiError(method === 'GET' ? 'Loading leave information took too long. Please try again.'
        : method === 'POST' ? 'Submitting leave took too long. Check your request list before trying again.'
          : 'Saving the leave decision took too long. Check the request list before trying again.', { code: 'TIMEOUT' });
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
    async reviewLeave(leaveId, status, { expectedUserId, expectedOwnerId } = {}) {
      let sent = false;
      try {
        const user = await authentication.loadSession();
        if (!user || (expectedUserId && user.id !== expectedUserId)) {
          throw new ApiError('Your session has changed. Please sign in again.', { status: 401, code: 'UNAUTHENTICATED' });
        }
        if (user.active !== true || !['manager', 'hr', 'admin'].includes(user.role)
          || (expectedOwnerId && expectedOwnerId.toLowerCase() === user.id.toLowerCase())) {
          throw new ApiError('Your account cannot review this leave request.', { status: 403, code: 'FORBIDDEN' });
        }
        if (!isRequestId(leaveId) || !['approved', 'rejected'].includes(status)) {
          throw new ApiError('Choose a valid leave request and decision.', { status: 400, code: 'VALIDATION_ERROR' });
        }
        sent = true;
        const result = await request('/leaves/' + leaveId + '/review', undefined, { method: 'PATCH', body: { status } });
        const leave = readLeavePage({ leaves: [result?.leave], pagination: { limit: 1, hasMore: false, nextBeforeId: null } }, 1).leaves[0];
        if (leave.id !== leaveId || leave.status !== status || leave.reviewedBy !== user.id || leave.reviewedAt === null
          || (expectedOwnerId && leave.employeeUserId !== expectedOwnerId)) throw invalid();
        return leave;
      } catch (error) {
        const safe = error instanceof ApiError ? new ApiError(error.message, error)
          : new ApiError('The decision could not be confirmed. Please check the request list.', { code: 'REQUEST_FAILED' });
        safe.outcomeUnknown = sent && (safe.code === 'INVALID_RESPONSE'
          || ![400, 401, 403, 404, 409, 413, 415, 422, 429].includes(safe.status));
        throw safe;
      }
    },
    async submitLeave(input, { expectedUserId } = {}) {
      let sent = false;
      try {
        const user = await authentication.loadSession();
        if (!user || (expectedUserId && user.id !== expectedUserId)) {
          throw new ApiError('Your session has changed. Please sign in again.', { status: 401, code: 'UNAUTHENTICATED' });
        }
        if (user.active !== true || !['employee', 'manager', 'hr', 'admin'].includes(user.role)) {
          throw new ApiError('Your account cannot apply for leave.', { status: 403, code: 'FORBIDDEN' });
        }
        const body = { type: input.type.trim(), startDate: input.startDate, endDate: input.endDate, reason: input.reason.trim() };
        sent = true;
        // Check/renew before writing; never replay a potentially committed POST.
        const result = await request('/leaves', undefined, { method: 'POST', body });
        const leave = readLeavePage({ leaves: [result?.leave], pagination: { limit: 1, hasMore: false, nextBeforeId: null } }, 1).leaves[0];
        if (leave.employeeUserId !== user.id || leave.status !== 'pending' || leave.reviewedBy !== null || leave.reviewedAt !== null
          || ['type', 'startDate', 'endDate', 'reason'].some(field => leave[field] !== body[field])) throw invalid();
        return leave;
      } catch (error) {
        const safe = error instanceof ApiError ? new ApiError(error.message, error)
          : new ApiError('The application could not be confirmed. Please check your request list.', { code: 'REQUEST_FAILED' });
        safe.outcomeUnknown = sent && (safe.code === 'INVALID_RESPONSE'
          || ![400, 401, 403, 404, 409, 413, 415, 422, 429].includes(safe.status));
        throw safe;
      }
    },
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
