import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './apiClient.js';
import { createAuthApi } from './authApi.js';

const user = { id: 'user-1', name: 'Ayesha', email: 'ayesha@example.test', role: 'employee', active: true };
const unauthorized = () => new ApiError('Sign in again.', { status: 401 });

describe('authentication transport', () => {
  it('reads a current session without unnecessary refresh or persisting provider fields', async () => {
    const request = vi.fn().mockResolvedValue({ user: { ...user, password: 'private' }, session: 'private' });
    expect(await createAuthApi({ request }).loadSession()).toEqual(user);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('/auth/me', expect.objectContaining({ method: 'GET' }));
  });

  it('renews an expired access cookie once, coalescing concurrent session reads', async () => {
    const request = vi.fn().mockRejectedValueOnce(unauthorized()).mockResolvedValueOnce({ user });
    const api = createAuthApi({ request });
    const results = await Promise.all([api.loadSession(), api.loadSession(), api.loadSession()]);
    expect(results).toEqual([user, user, user]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith('/auth/refresh', expect.objectContaining({ method: 'POST', body: {} }));
  });

  it('treats missing credentials as signed out without an infinite refresh loop', async () => {
    const request = vi.fn().mockRejectedValue(unauthorized());
    expect(await createAuthApi({ request }).loadSession()).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not refresh or hide an Auth outage as an invalid password', async () => {
    const outage = new ApiError('Unavailable.', { status: 503 });
    const request = vi.fn().mockRejectedValue(outage);
    await expect(createAuthApi({ request }).loadSession()).rejects.toBe(outage);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not renew a disabled application account', async () => {
    const request = vi.fn().mockRejectedValue(new ApiError('Disabled.', { status: 403 }));
    expect(await createAuthApi({ request }).loadSession()).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('sends only email/password and never retries login after a network failure', async () => {
    const request = vi.fn().mockRejectedValue(new ApiError('Offline.', { code: 'NETWORK_ERROR' }));
    const api = createAuthApi({ request });
    await expect(api.login({ email: user.email, password: ' Ab1! ', role: 'admin' })).rejects.toThrow('Offline.');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].body).toEqual({ email: user.email, password: ' Ab1! ' });
  });

  it('serializes cookie-changing requests so a late refresh cannot undo logout', async () => {
    let resolveRefresh;
    const request = vi.fn().mockRejectedValueOnce(unauthorized())
      .mockImplementationOnce(() => new Promise(resolve => { resolveRefresh = resolve; }))
      .mockResolvedValueOnce({ message: 'Signed out.' });
    const api = createAuthApi({ request });
    const session = api.loadSession();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    const logout = api.logout();
    expect(request).toHaveBeenCalledTimes(2);
    resolveRefresh({ user });
    await session;
    await logout;
    expect(request.mock.calls.map(([path]) => path)).toEqual(['/auth/me', '/auth/refresh', '/auth/logout']);
  });

  it('rejects an invalid public user instead of establishing a session from it', async () => {
    const request = vi.fn().mockResolvedValue({ user: { ...user, role: 'super-admin' } });
    await expect(createAuthApi({ request }).login({ email: user.email, password: ' Ab1! ' }))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});
