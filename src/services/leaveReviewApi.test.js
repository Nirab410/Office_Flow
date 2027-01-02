import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './apiClient.js';
import { createLeaveApi } from './leaveApi.js';

const REVIEWER = '00000000-0000-4000-8000-000000000010';
const OWNER = '00000000-0000-4000-8000-000000000001';
const manager = { id: REVIEWER, role: 'manager', active: true };
const leave = { id: 41, employeeUserId: OWNER, employeeName: 'Ayesha', type: 'Annual Leave',
  startDate: '2026-12-30', endDate: '2027-01-02', reason: 'Family visit.', status: 'approved', days: 4,
  reviewedBy: REVIEWER, reviewedAt: '2027-01-02T10:00:00.000Z' };
const context = { expectedUserId: REVIEWER, expectedOwnerId: OWNER };
function fixture({ identity = manager, result = { leave }, failure } = {}) {
  const patch = failure ? vi.fn().mockRejectedValue(failure) : vi.fn().mockResolvedValue(result);
  const loadSession = vi.fn().mockResolvedValue(identity);
  return { patch, loadSession, api: createLeaveApi({ client: { patch }, authentication: { loadSession } }) };
}
afterEach(() => vi.useRealTimers());

describe('leave review transport', () => {
  it('checks the reviewer session before sending only a same-origin JSON decision', async () => {
    const events = [];
    const loadSession = vi.fn(async () => { events.push('session'); return manager; });
    const fetcher = vi.fn(async () => { events.push('patch'); return new Response(JSON.stringify({ leave: { ...leave, employeeId: 17 } }), { status: 200 }); });
    const api = createLeaveApi({ client: createApiClient('/api', fetcher), authentication: { loadSession } });
    expect(await api.reviewLeave(41, 'approved', context)).toEqual(leave);
    expect(events).toEqual(['session', 'patch']);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/leaves/41/review', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ status: 'approved' }), credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, signal: expect.any(AbortSignal),
    }));
  });

  it.each(['manager', 'hr', 'admin'])('allows %s rejection through the same endpoint', async role => {
    const { api, patch } = fixture({ identity: { ...manager, role }, result: { leave: { ...leave, status: 'rejected' } } });
    expect((await api.reviewLeave(41, 'rejected', context)).status).toBe('rejected');
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it.each([null, { ...manager, id: OWNER }, { ...manager, role: 'employee' }, { ...manager, active: false }])
  ('does not PATCH when the reviewer identity/access no longer matches', async identity => {
    const { api, patch } = fixture({ identity });
    await expect(api.reviewLeave(41, 'approved', context)).rejects.toMatchObject({ outcomeUnknown: false });
    expect(patch).not.toHaveBeenCalled();
  });

  it('does not send a self-review or a decision during an authentication outage', async () => {
    const { api, patch, loadSession } = fixture();
    await expect(api.reviewLeave(41, 'approved', { ...context, expectedOwnerId: REVIEWER })).rejects.toMatchObject({ status: 403, outcomeUnknown: false });
    loadSession.mockRejectedValueOnce(new ApiError('Auth unavailable.', { status: 503 }));
    await expect(api.reviewLeave(41, 'approved', context)).rejects.toMatchObject({ status: 503, outcomeUnknown: false });
    expect(patch).not.toHaveBeenCalled();
  });

  it.each([[0, 'approved'], ['41', 'approved'], [41, 'pending'], [41, 'cancelled']])
  ('rejects invalid IDs or decisions before PATCH', async (id, status) => {
    const { api, patch } = fixture();
    await expect(api.reviewLeave(id, status, context)).rejects.toMatchObject({ status: 400, outcomeUnknown: false });
    expect(patch).not.toHaveBeenCalled();
  });

  it.each([400, 401, 403, 404, 409, 429])('does not replay rejected HTTP %s decisions or discard field errors', async status => {
    const { api, patch, loadSession } = fixture({ failure: new ApiError('Check the request.', { status, fieldErrors: { endDate: 'Allowance exhausted.' } }) });
    await expect(api.reviewLeave(41, 'approved', context)).rejects.toMatchObject({ status, outcomeUnknown: false, fieldErrors: { endDate: 'Allowance exhausted.' } });
    expect(patch).toHaveBeenCalledTimes(1);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it.each([new ApiError('Offline.', { code: 'NETWORK_ERROR' }), new ApiError('Unavailable.', { status: 503 })])
  ('marks sent but unconfirmed decisions as uncertain without resending', async failure => {
    const { api, patch } = fixture({ failure });
    await expect(api.reviewLeave(41, 'approved', context)).rejects.toMatchObject({ outcomeUnknown: true });
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it.each([{}, { leave: { ...leave, id: 42 } }, { leave: { ...leave, status: 'rejected' } },
    { leave: { ...leave, reviewedBy: OWNER } }, { leave: { ...leave, reviewedAt: null } },
    { leave: { ...leave, employeeUserId: REVIEWER } }])
  ('does not confirm malformed or mismatched decision responses', async result => {
    const { api, patch } = fixture({ result });
    await expect(api.reviewLeave(41, 'approved', context)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', outcomeUnknown: true });
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('bounds review time and requires checking the list after a timeout', async () => {
    vi.useFakeTimers();
    const { api, patch } = fixture();
    patch.mockImplementation((_path, _body, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Timed out.', 'AbortError')));
    }));
    const rejected = expect(api.reviewLeave(41, 'approved', context)).rejects.toMatchObject({ code: 'TIMEOUT', outcomeUnknown: true });
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(patch).toHaveBeenCalledTimes(1);
  });
});
