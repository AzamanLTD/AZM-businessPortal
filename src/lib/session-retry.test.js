import { afterEach, expect, it, vi } from 'vitest';
import { clearAccessToken, getAccessToken, logoutBusinessSession, restoreBusinessSession, request, setAccessToken } from './apiCore';

vi.mock('./socket', () => ({ disconnectSocket: vi.fn(), updateSocketToken: vi.fn() }));

afterEach(() => {
  clearAccessToken();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function delayedRefresh() {
  setAccessToken('first');
  localStorage.setItem('admin_selected_biz', 'one');
  const refresh = deferred();
  const started = deferred();
  const send = vi.fn(async (url, options) => {
    if (url.endsWith('/api/auth/business-session')) {
      started.resolve();
      return refresh.promise;
    }
    return options.headers.get('Authorization') === 'Bearer first'
      ? reply({}, 401) : reply({ saved: true });
  });
  vi.stubGlobal('fetch', send);
  return { send, started: started.promise, finish: () => refresh.resolve(reply({ accessToken: 'renewed' })) };
}
const save = () => request('/api/storefront/me/draft', { method: 'PUT', body: '{}' });

it.each(['change business', 'clear business', 'sign out', 'new login'])('does not replay a write after %s', async (event) => {
  const lab = delayedRefresh();
  const pending = save();
  await lab.started;
  if (event === 'change business') localStorage.setItem('admin_selected_biz', 'two');
  if (event === 'clear business') localStorage.removeItem('admin_selected_biz');
  if (event === 'sign out') clearAccessToken();
  if (event === 'new login') setAccessToken('second');
  lab.finish();
  await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CONTEXT_CHANGED' });
  expect(lab.send).toHaveBeenCalledTimes(2);
  expect(getAccessToken()).toBe(event === 'sign out' ? null : event === 'new login' ? 'second' : 'renewed');
});

it('shares one refresh and keeps the same business on both retries', async () => {
  const lab = delayedRefresh();
  const pending = Promise.all([save(), save()]);
  await lab.started;
  await new Promise(resolve => setTimeout(resolve, 0));
  lab.finish();
  await expect(pending).resolves.toEqual([{ saved: true }, { saved: true }]);
  expect(lab.send).toHaveBeenCalledTimes(5);
  for (const [, options] of lab.send.mock.calls.slice(-2)) {
    expect(options.headers.get('x-admin-business-id')).toBe('one');
    expect(options.headers.get('Authorization')).toBe('Bearer renewed');
  }
});

it('does not refresh a late refusal under a new login', async () => {
  const delayed = deferred();
  const send = vi.fn().mockReturnValueOnce(delayed.promise);
  vi.stubGlobal('fetch', send);
  setAccessToken('first');
  const pending = save();
  setAccessToken('second');
  delayed.resolve(reply({}, 401));
  await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CONTEXT_CHANGED' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(getAccessToken()).toBe('second');
});

it('retires a session before logout returns and leaves a later login alone', async () => {
  const lab = delayedRefresh();
  const pending = save();
  await lab.started;
  const logout = deferred();
  lab.send.mockReturnValueOnce(logout.promise);
  const leaving = logoutBusinessSession();
  lab.finish();
  await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CONTEXT_CHANGED' });
  expect(getAccessToken()).toBeNull();
  expect(lab.send).toHaveBeenCalledTimes(3);
  setAccessToken('second');
  logout.resolve(reply({}));
  await leaving;
  expect(getAccessToken()).toBe('second');
});

it.each(['business', 'account'])('discards a late successful response after a %s change', async kind => {
  setAccessToken('first');
  const late = deferred();
  vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(late.promise));
  const old = request('/api/business/me');
  if (kind === 'business') localStorage.setItem('admin_selected_biz', 'other');
  else setAccessToken('second');
  late.resolve(reply({ business: { id: 'old' } }));
  await expect(old).rejects.toMatchObject({ code: 'REQUEST_CONTEXT_CHANGED' });
});

it('does not restore an outgoing cookie after an offline logout until fresh sign-in', async () => {
  setAccessToken('first');
  const send = vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(reply({ accessToken: 'renewed' }));
  vi.stubGlobal('fetch', send);
  await expect(logoutBusinessSession()).rejects.toThrow('offline');
  await expect(restoreBusinessSession()).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  setAccessToken('second');
  await expect(restoreBusinessSession()).resolves.toMatchObject({ accessToken: 'renewed' });
});

it('reuses a completed renewal when a slower request returns 401', async () => {
  const late = deferred();
  setAccessToken('first');
  const send = vi.fn().mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(reply({}, 401))
    .mockResolvedValueOnce(reply({ accessToken: 'fresh' }))
    .mockResolvedValueOnce(reply({ saved: true }))
    .mockResolvedValueOnce(reply({ saved: true }));
  vi.stubGlobal('fetch', send);
  const old = save();
  await save();
  late.resolve(reply({}, 401));
  await expect(old).resolves.toEqual({ saved: true });
  expect(send.mock.calls[4][1].headers.get('Authorization')).toBe('Bearer fresh');
  expect(send.mock.calls.filter(([url]) => url.endsWith('/business-session'))).toHaveLength(1);
});

it.each([429, 503])('preserves the session on refresh status %i without replaying a write', async status => {
  setAccessToken('first');
  const send = vi.fn().mockResolvedValueOnce(reply({}, 401)).mockResolvedValueOnce(reply({}, status));
  vi.stubGlobal('fetch', send);
  await expect(save()).rejects.toMatchObject({ statusCode: status });
  expect(send).toHaveBeenCalledTimes(2);
  expect(getAccessToken()).toBe('first');
});

it.each(['login', 'sso'])('waits for logout before starting %s on the same browser', async method => {
  setAccessToken('first');
  const late = deferred();
  const send = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValueOnce(reply({ accessToken: 'second' }));
  vi.stubGlobal('fetch', send);
  const leaving = logoutBusinessSession();
  const login = request('/api/auth/business-session/' + method, { method: 'POST' });
  expect(send).toHaveBeenCalledTimes(1);
  late.resolve(reply({}));
  await leaving;
  await expect(login).resolves.toEqual({ accessToken: 'second' });
});

it('reports an unconfirmed logout and keeps the outgoing cookie blocked', async () => {
  setAccessToken('first');
  const send = vi.fn().mockResolvedValueOnce(reply({}, 503));
  vi.stubGlobal('fetch', send);
  await expect(logoutBusinessSession()).rejects.toThrow('not confirmed');
  await expect(restoreBusinessSession()).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});
