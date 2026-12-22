import { afterEach, expect, it, vi } from 'vitest';
import { clearAccessToken, getAccessToken, logoutBusinessSession, request, setAccessToken } from './apiCore';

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
