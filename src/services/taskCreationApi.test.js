import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './apiClient.js';
import { createTaskApi } from './taskApi.js';
import { isCalendarDate, officeToday } from './officeDate.js';

const ID = '00000000-0000-4000-8000-000000000010';
const PERSON = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const manager = { id: ID, name: 'Manager', role: 'manager', active: true };
const input = { title: '  Monthly report  ', description: '  Prepare department report.  ',
  assigneeId: PERSON, priority: 'high', dueDate: '2099-01-10' };
const rawTask = { id: 10, ...input, title: 'Monthly report', description: 'Prepare department report.',
  status: 'pending', startDate: null, createdBy: ID, assignees: [{ id: PERSON, name: 'Ayesha' }] };
const people = (assignees = [{ id: PERSON, name: 'Ayesha' }], pagination = {}) => ({ assignees,
  pagination: { limit: 50, hasMore: false, nextAfterId: null, ...pagination } });
afterEach(() => vi.useRealTimers());

describe('task creation transport', () => {
  it('refreshes/checks authentication before posting only the allowed task fields once', async () => {
    const events = [];
    const loadSession = vi.fn(async () => { events.push('session'); return manager; });
    const post = vi.fn(async () => { events.push('post'); return { task: { ...rawTask, private: 'hidden' }, session: 'hidden' }; });
    const task = await createTaskApi({ client: { post }, authentication: { loadSession } })
      .createTask({ ...input, role: 'admin', employeeId: 999, createdBy: PERSON }, { expectedUserId: ID });
    expect(events).toEqual(['session', 'post']);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/tasks', { ...input, title: 'Monthly report', description: 'Prepare department report.' }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(task).toMatchObject({ id: 10, status: 'pending', assignees: [{ id: PERSON, name: 'Ayesha' }] });
    expect(task).not.toHaveProperty('private');
  });

  it.each([null, { ...manager, role: 'employee' }, { ...manager, role: 'hr' }, { ...manager, id: OTHER }])
  ('does not submit when the authenticated manager/session no longer matches the form', async identity => {
    const post = vi.fn();
    const loadSession = vi.fn().mockResolvedValue(identity);
    await expect(createTaskApi({ client: { post }, authentication: { loadSession } }).createTask(input, { expectedUserId: ID }))
      .rejects.toMatchObject({ outcomeUnknown: false });
    expect(post).not.toHaveBeenCalled();
  });

  it('an authentication outage before POST is a known failure with no possible task creation', async () => {
    const post = vi.fn();
    const loadSession = vi.fn().mockRejectedValue(new ApiError('Auth unavailable.', { status: 503 }));
    await expect(createTaskApi({ client: { post }, authentication: { loadSession } }).createTask(input))
      .rejects.toMatchObject({ status: 503, outcomeUnknown: false });
    expect(post).not.toHaveBeenCalled();
  });

  it('does not replay POST on a 401 or discard field errors after a known validation failure', async () => {
    for (const error of [new ApiError('Sign in again.', { status: 401 }),
      new ApiError('Choose another employee.', { status: 400, fieldErrors: { assigneeId: 'No longer active.' } })]) {
      const post = vi.fn().mockRejectedValue(error);
      const loadSession = vi.fn().mockResolvedValue(manager);
      await expect(createTaskApi({ client: { post }, authentication: { loadSession } }).createTask(input))
        .rejects.toMatchObject({ status: error.status, fieldErrors: error.fieldErrors, outcomeUnknown: false });
      expect(post).toHaveBeenCalledTimes(1);
      expect(loadSession).toHaveBeenCalledTimes(1);
    }
  });

  it.each([new ApiError('Offline.', { code: 'NETWORK_ERROR' }), new ApiError('Database unavailable.', { status: 503 })])
  ('marks a potentially committed POST as uncertain and never retries it', async error => {
    const post = vi.fn().mockRejectedValue(error);
    await expect(createTaskApi({ client: { post }, authentication: { loadSession: vi.fn().mockResolvedValue(manager) } }).createTask(input))
      .rejects.toMatchObject({ outcomeUnknown: true });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('treats an incomplete success response as uncertain instead of claiming the task failed to save', async () => {
    const post = vi.fn().mockResolvedValue({ task: null });
    await expect(createTaskApi({ client: { post }, authentication: { loadSession: vi.fn().mockResolvedValue(manager) } }).createTask(input))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE', outcomeUnknown: true });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('bounds task creation time and exposes timeout uncertainty without resending', async () => {
    vi.useFakeTimers();
    const post = vi.fn((_path, _body, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Timed out.', 'AbortError')));
    }));
    const api = createTaskApi({ client: { post }, authentication: { loadSession: vi.fn().mockResolvedValue(manager) } });
    const rejected = expect(api.createTask(input)).rejects.toMatchObject({ code: 'TIMEOUT', outcomeUnknown: true });
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('eligible team member transport', () => {
  it('sends bounded name/cursor queries and strips internal employee details', async () => {
    const get = vi.fn().mockResolvedValue(people([{ id: OTHER, name: 'Hasan', salary: 'private', employeeId: 17 }], { limit: 1 }));
    const result = await createTaskApi({ client: { get } }).listAssignees({ search: '  Hasan %_  ', afterId: PERSON, limit: 1, role: 'admin' });
    const query = new URL(get.mock.calls[0][0], 'http://localhost:5173').searchParams;
    expect(Object.fromEntries(query)).toEqual({ limit: '1', search: 'Hasan %_', afterId: PERSON });
    expect(result).toEqual(people([{ id: OTHER, name: 'Hasan' }], { limit: 1 }));
  });

  it('renews an expired GET session once and returns an empty eligible list normally', async () => {
    const get = vi.fn().mockRejectedValueOnce(new ApiError('Expired.', { status: 401 })).mockResolvedValueOnce(people([]));
    const loadSession = vi.fn().mockResolvedValue(manager);
    expect(await createTaskApi({ client: { get }, authentication: { loadSession } }).listAssignees()).toEqual(people([]));
    expect(get).toHaveBeenCalledTimes(2);
    expect(loadSession).toHaveBeenCalledTimes(1);
  });

  it.each([people([{ id: PERSON, name: 'Ayesha' }, { id: PERSON, name: 'Duplicate' }]),
    people([{ id: 'not-a-uuid', name: 'Invalid' }]), people([], { nextAfterId: PERSON })])
  ('rejects invalid directory pages before they can become assignment options', async value => {
    await expect(createTaskApi({ client: { get: vi.fn().mockResolvedValue(value) } }).listAssignees())
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('office date validation', () => {
  it('uses the Dhaka day across UTC midnight boundaries', () => {
    expect(officeToday(Date.UTC(2027, 0, 2, 17, 59))).toBe('2027-01-02');
    expect(officeToday(Date.UTC(2027, 0, 2, 18))).toBe('2027-01-03');
  });
  it('accepts actual leap dates and rejects rolled-over or malformed calendar values', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    for (const value of ['2027-02-29', '2027-04-31', '2027-1-02', '', undefined]) expect(isCalendarDate(value)).toBe(false);
  });
});
