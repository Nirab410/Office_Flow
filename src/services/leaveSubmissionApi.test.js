import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './apiClient.js';
import { createLeaveApi } from './leaveApi.js';

const ID = '00000000-0000-4000-8000-000000000010';
const OTHER = '00000000-0000-4000-8000-000000000001';
const employee = { id: ID, role: 'employee', active: true };
const input = { type: ' Annual Leave ', startDate: '2099-12-30', endDate: '2100-01-02', reason: ' Family visit. ' };
const leave = { id: 100, employeeUserId: ID, employeeName: 'Ayesha', type: 'Annual Leave', startDate: input.startDate,
  endDate: input.endDate, reason: 'Family visit.', status: 'pending', days: 4, reviewedBy: null, reviewedAt: null };
function fixture({ identity = employee, result = { leave }, failure } = {}) {
  const post = failure ? vi.fn().mockRejectedValue(failure) : vi.fn().mockResolvedValue(result);
  const loadSession = vi.fn().mockResolvedValue(identity);
  return { post, loadSession, api: createLeaveApi({ client: { post }, authentication: { loadSession } }) };
}
afterEach(() => vi.useRealTimers());

describe('leave application transport', () => {
  it('checks the session, sends only four fields as same-origin JSON, and returns public pending data', async () => {
    const events = [];
    const loadSession = vi.fn(async () => { events.push('session'); return employee; });
    const fetcher = vi.fn(async () => { events.push('post'); return new Response(JSON.stringify({ leave: { ...leave, employeeId: 17 } }), { status: 201 }); });
    const api = createLeaveApi({ client: createApiClient('/api', fetcher), authentication: { loadSession } });
    const result = await api.submitLeave({ ...input, employeeUserId: OTHER, role: 'admin', status: 'approved', days: 0 }, { expectedUserId: ID });
    expect(events).toEqual(['session', 'post']);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/leaves', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', body: JSON.stringify({ ...input, type: 'Annual Leave', reason: 'Family visit.' }),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, signal: expect.any(AbortSignal),
    }));
    expect(result).toEqual(leave);
  });

  it.each(['employee', 'manager', 'hr', 'admin'])('allows %s to submit as their current identity', async role => {
    const { api, post } = fixture({ identity: { ...employee, role } });
    await api.submitLeave(input, { expectedUserId: ID });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([null, { ...employee, id: OTHER }, { ...employee, active: false }, { ...employee, role: 'owner' }])
  ('does not post for an absent/changed/disabled identity', async identity => {
    const { api, post } = fixture({ identity });
    await expect(api.submitLeave(input, { expectedUserId: ID })).rejects.toMatchObject({ outcomeUnknown: false });
    expect(post).not.toHaveBeenCalled();
  });

  it('treats preflight authentication failure as known not submitted', async () => {
    const { api, post, loadSession } = fixture();
    loadSession.mockRejectedValueOnce(new ApiError('Auth unavailable.', { status: 503 }));
    await expect(api.submitLeave(input)).rejects.toMatchObject({ status: 503, outcomeUnknown: false });
    expect(post).not.toHaveBeenCalled();
  });

  it.each([400, 401, 403, 409, 429])('does not replay POST on HTTP %s and preserves safe field errors', async status => {
    const { api, post, loadSession } = fixture({ failure: new ApiError('Check the request.', { status, fieldErrors: { endDate: 'Not enough allowance.' } }) });
    await expect(api.submitLeave(input)).rejects.toMatchObject({ status, outcomeUnknown: false, fieldErrors: { endDate: 'Not enough allowance.' } });
    expect(post).toHaveBeenCalledTimes(1);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it.each([new ApiError('Offline.', { code: 'NETWORK_ERROR' }), new ApiError('Unavailable.', { status: 503 })])
  ('marks an unconfirmed sent application as uncertain without resending', async failure => {
    const { api, post } = fixture({ failure });
    await expect(api.submitLeave(input)).rejects.toMatchObject({ outcomeUnknown: true });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([{ leave: null }, { leave: { ...leave, employeeUserId: OTHER } }, { leave: { ...leave, status: 'approved' } },
    { leave: { ...leave, reason: 'Another application.' } }, { leave: { ...leave, days: 99 } }])
  ('does not confirm a malformed, wrong-owner or mismatched response', async result => {
    const { api, post } = fixture({ result });
    await expect(api.submitLeave(input)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', outcomeUnknown: true });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('times out the POST and requires checking the list without retrying', async () => {
    vi.useFakeTimers();
    const { api, post } = fixture();
    post.mockImplementation((_path, _body, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Timed out.', 'AbortError')));
    }));
    const rejected = expect(api.submitLeave(input)).rejects.toMatchObject({ code: 'TIMEOUT', outcomeUnknown: true });
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(post).toHaveBeenCalledTimes(1);
  });
});
