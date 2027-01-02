import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './apiClient.js';
import { createLeaveApi } from './leaveApi.js';

const ID = '00000000-0000-4000-8000-000000000010';
const OTHER = '00000000-0000-4000-8000-000000000001';
const leave = { id: 9, employeeUserId: ID, employeeName: 'Ayesha', type: 'Annual Leave', reason: 'Family visit.',
  startDate: '2026-12-30', endDate: '2027-01-02', days: 4, status: 'pending', reviewedBy: null, reviewedAt: null };
const page = (leaves = [leave], pagination = {}) => ({ leaves, pagination: { limit: 20, hasMore: false, nextBeforeId: null, ...pagination } });
const summary = { employeeUserId: ID, year: 2027, balances: [
  { type: 'Annual Leave', quotaExempt: false, totalDays: 14.5, usedDays: 3, remainingDays: 11.5 },
  { type: 'Unpaid Leave', quotaExempt: true, totalDays: null, usedDays: 2, remainingDays: null },
] };
afterEach(() => vi.useRealTimers());

describe('leave reads', () => {
  it('sends only bounded list filters and returns public rows without private data', async () => {
    const get = vi.fn().mockResolvedValue(page([{ ...leave, employeeId: 17, internal: 'hidden' }]));
    const result = await createLeaveApi({ client: { get } }).listLeaves({ status: 'pending', type: 'Annual Leave', employeeUserId: ID,
      role: 'admin', actor: OTHER, scope: 'all' });
    expect(get.mock.calls[0][0]).toBe('/leaves?limit=20&status=pending&type=Annual+Leave&employeeUserId=' + ID);
    expect(get.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(result).toEqual(page());
  });

  it('preserves descending cursor pagination and treats an empty list as valid', async () => {
    const get = vi.fn().mockResolvedValueOnce(page([leave], { limit: 1, hasMore: true, nextBeforeId: 9 }))
      .mockResolvedValueOnce(page([], { limit: 1 }));
    const api = createLeaveApi({ client: { get } });
    expect((await api.listLeaves({ limit: 1 })).pagination.nextBeforeId).toBe(9);
    expect((await api.listLeaves({ limit: 1, beforeId: 9 })).leaves).toEqual([]);
    expect(get.mock.calls[1][0]).toContain('beforeId=9');
  });

  it('loads only personal balances for an explicit year, preserving fractions and unpaid nulls', async () => {
    const get = vi.fn().mockResolvedValue({ ...summary, internal: 'hidden', balances: summary.balances.map(row => ({ ...row, typeId: 17 })) });
    const result = await createLeaveApi({ client: { get } }).getMyBalances(2027, { expectedUserId: ID, employeeUserId: OTHER });
    expect(get.mock.calls[0][0]).toBe('/leaves/balances?year=2027');
    expect(result).toEqual(summary);
    expect(result.balances[0].remainingDays).toBe(11.5);
  });

  it('accepts configured custom types and zero allowances without inventing defaults', async () => {
    const value = { ...summary, balances: [{ type: 'Study Leave', quotaExempt: false, totalDays: 0, usedDays: 0, remainingDays: 0 }] };
    const get = vi.fn().mockResolvedValue(value);
    expect(await createLeaveApi({ client: { get } }).getMyBalances(2027)).toEqual(value);
  });

  it.each(['requests', 'balances'])('renews an expired %s GET once through the shared Auth service', async mode => {
    const get = vi.fn().mockRejectedValueOnce(new ApiError('Expired.', { status: 401 })).mockResolvedValueOnce(mode === 'requests' ? page() : summary);
    const loadSession = vi.fn().mockResolvedValue({ id: ID, role: 'employee' });
    const api = createLeaveApi({ client: { get }, authentication: { loadSession } });
    if (mode === 'requests') await api.listLeaves(); else await api.getMyBalances(2027);
    expect(get).toHaveBeenCalledTimes(2);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it('offers sign-in when renewal has no active user without a second GET', async () => {
    const get = vi.fn().mockRejectedValue(new ApiError('Expired.', { status: 401 }));
    const api = createLeaveApi({ client: { get }, authentication: { loadSession: vi.fn().mockResolvedValue(null) } });
    await expect(api.listLeaves()).rejects.toMatchObject({ status: 401 });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it.each([400, 403, 429, 503])('surfaces HTTP %s without automatic retries or loss of field errors', async status => {
    const error = new ApiError('Please check leave information.', { status, fieldErrors: { status: 'Choose a valid status.' } });
    const get = vi.fn().mockRejectedValue(error);
    const loadSession = vi.fn();
    await expect(createLeaveApi({ client: { get }, authentication: { loadSession } }).listLeaves()).rejects.toBe(error);
    expect(get).toHaveBeenCalledTimes(1);
    expect(loadSession).not.toHaveBeenCalled();
  });

  it.each([
    page([leave, leave]), page([{ ...leave, status: 'Unknown' }]), page([{ ...leave, days: 99 }]),
    page([{ ...leave, startDate: '2027-02-30' }]), page([], { hasMore: true, nextBeforeId: 9 }),
  ])('rejects invalid request pages before rendering', async value => {
    await expect(createLeaveApi({ client: { get: vi.fn().mockResolvedValue(value) } }).listLeaves()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it.each([
    { ...summary, employeeUserId: OTHER }, { ...summary, year: 2026 },
    { ...summary, balances: [summary.balances[0], summary.balances[0]] },
    { ...summary, balances: [{ ...summary.balances[0], remainingDays: -1 }] },
    { ...summary, balances: [{ ...summary.balances[1], totalDays: 100 }] },
  ])('rejects wrong-owner/year or malformed balance summaries', async value => {
    await expect(createLeaveApi({ client: { get: vi.fn().mockResolvedValue(value) } }).getMyBalances(2027, { expectedUserId: ID }))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('does not send invalid years to the server', async () => {
    const get = vi.fn();
    const api = createLeaveApi({ client: { get } });
    for (const year of [0, 10000, '2027', 2027.5]) await expect(api.getMyBalances(year)).rejects.toMatchObject({ status: 400 });
    expect(get).not.toHaveBeenCalled();
  });

  it('does not renew a cancelled read even if its delayed response reports 401', async () => {
    const controller = new AbortController();
    const get = vi.fn(async () => { controller.abort(); throw new ApiError('Expired.', { status: 401 }); });
    const loadSession = vi.fn();
    await expect(createLeaveApi({ client: { get }, authentication: { loadSession } }).listLeaves({}, { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(loadSession).not.toHaveBeenCalled();
  });

  it('times out a hung GET without retrying', async () => {
    vi.useFakeTimers();
    const get = vi.fn((_path, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Timed out.', 'AbortError')));
    }));
    const rejected = expect(createLeaveApi({ client: { get } }).listLeaves()).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(get).toHaveBeenCalledTimes(1);
  });
});
