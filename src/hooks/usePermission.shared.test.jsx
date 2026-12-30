// The person's rights are asked for once and shared: however many components
// read them, one request; a focus asks again at most once, and only when the
// answer is old. A permission refusal or a changed grant asks once.
// Unrelated refusals (not verified, owner only) do not ask.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';

const requestMock = vi.fn();
vi.mock('@/lib/api', () => ({ request: (...args) => requestMock(...args) }));

import PermissionGate from '@/components/PermissionGate';
import { AuthContext } from '@/lib/AuthContext';
import { usePermission, rightsKey } from './usePermission';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { request as send } from '@/lib/apiCore';

function Probe({ id }) {
  const { status, hasPermission } = usePermission();
  return <div data-testid={`probe-${id}`}>{status}:{String(hasPermission('orders.view'))}</div>;
}

function renderMany(client, count = 5) {
  const auth = { user: { id: 'user-emp' }, bizProfile: { id: 'biz-1', userId: 'user-owner' }, isAdmin: false };
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        {Array.from({ length: count }, (_, i) => <Probe key={i} id={i} />)}
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const asks = () => requestMock.mock.calls.filter(([path]) => path === '/api/business-os/employees/me').length;

describe('usePermission shares one answer', () => {
  let client;
  beforeEach(() => {
    requestMock.mockReset();
    requestMock.mockResolvedValue({ employee: { role: 'STAFF', effectivePermissions: ['orders.view'] } });
    invalidatePermissionCache();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('reads rights for each selected workplace and rejects an answer for another job', async () => {
    requestMock.mockResolvedValue({ employee: {
      userId: 'staff', businessProfileId: 'first', status: 'ACTIVE', effectivePermissions: ['orders.view'],
    } });
    const tree = (id) => (
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={{ user: { id: 'staff' }, bizProfile: { id, userId: 'owner' } }}>
          <Probe id="worker" />
        </AuthContext.Provider>
      </QueryClientProvider>
    );
    const view = render(tree('first'));
    await waitFor(() => expect(screen.getByTestId('probe-worker').textContent).toBe('resolved:true'));
    view.rerender(tree('second'));
    await waitFor(() => expect(screen.getByTestId('probe-worker').textContent).toBe('resolved:false'));
    expect(requestMock.mock.calls.map(([, options]) => options.headers['x-azaman-business']))
      .toEqual(['first', 'second']);
  });

  it.each([true, false])('keeps explicit till access %s separate from general order management', async (allowed) => {
    requestMock.mockResolvedValue({ employee: { canUseTill: allowed, effectivePermissions: allowed ? [] : ['orders.manage'] } });
    render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={{ user: { id: 'worker' }, bizProfile: { id: 'biz', userId: 'owner' } }}>
          <Probe id="worker" />
          <PermissionGate area="/pos" permission="orders.manage"><span>Ring a sale</span></PermissionGate>
          <PermissionGate area="/orders" permission="orders.manage"><span>Manage orders</span></PermissionGate>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('probe-worker').textContent).toBe('resolved:false'));
    expect(Boolean(screen.queryByText('Ring a sale'))).toBe(allowed);
    expect(Boolean(screen.queryByText('Manage orders'))).toBe(!allowed);
  });

  it('asks the server once for five components', async () => {
    renderMany(client, 5);
    await waitFor(() => expect(screen.getByTestId('probe-4').textContent).toBe('resolved:true'));
    expect(asks()).toBe(1);
  });

  it('a focus soon after asks nothing; a focus once the answer is old asks once for all', async () => {
    renderMany(client, 5);
    await waitFor(() => expect(screen.getByTestId('probe-0').textContent).toBe('resolved:true'));
    await act(async () => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus')); });
    expect(asks()).toBe(1);
    // The answer is now old.
    const key = rightsKey('biz-1', 'user-emp');
    const state = client.getQueryCache().find({ queryKey: key }).state;
    client.getQueryCache().find({ queryKey: key }).setState({ ...state, dataUpdatedAt: Date.now() - 60_000 });
    await act(async () => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(asks()).toBe(2));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(asks()).toBe(2);
  });

  it('never shows one person\'s rights while the next person\'s load, even with the app\'s keep-previous default', async () => {
    const app = new QueryClient({ defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData } } });
    const tree = (userId) => (
      <QueryClientProvider client={app}>
        <AuthContext.Provider value={{ user: { id: userId }, bizProfile: { id: 'biz-1', userId: 'user-owner' }, isAdmin: false }}>
          <Probe id="x" />
        </AuthContext.Provider>
      </QueryClientProvider>
    );
    const view = render(tree('user-a'));
    await waitFor(() => expect(screen.getByTestId('probe-x').textContent).toBe('resolved:true'));
    requestMock.mockImplementation(() => new Promise(() => {})); // the next person's rights never arrive
    view.rerender(tree('user-b'));
    expect(screen.getByTestId('probe-x').textContent).toBe('unresolved:false');
  });

  it('a refusal naming a right asks again once, even when several arrive together', async () => {
    renderMany(client, 5);
    await waitFor(() => expect(screen.getByTestId('probe-0').textContent).toBe('resolved:true'));
    requestMock.mockResolvedValue({ employee: { role: 'STAFF', effectivePermissions: [] } });
    await act(async () => { invalidatePermissionCache(); invalidatePermissionCache(); invalidatePermissionCache(); });
    await waitFor(() => expect(screen.getByTestId('probe-3').textContent).toBe('resolved:false'));
    expect(asks()).toBe(2);
  });

  it('refreshes all readers once after a transaction loses access and never retries the write', async () => {
    renderMany(client);
    await waitFor(() => expect(screen.getByTestId('probe-0').textContent).toBe('resolved:true'));
    const refused = (code) => new Response(JSON.stringify({ success: false, code }), { status: 403 });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(refused('NOT_VERIFIED'))
      .mockResolvedValueOnce(refused('WORK_ACCESS_CHANGED'));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const save = () => send('/api/business-os/hotel/housekeeping/task/inspect', { method: 'POST' });
      await act(async () => { await expect(save()).rejects.toMatchObject({ statusCode: 403, code: 'NOT_VERIFIED' }); });
      expect(asks()).toBe(1);
      requestMock.mockResolvedValue({ employee: { role: 'STAFF', effectivePermissions: [] } });
      await act(async () => { await expect(save()).rejects.toMatchObject({ statusCode: 403, code: 'WORK_ACCESS_CHANGED' }); });
      await waitFor(() => {
        for (let i = 0; i < 5; i++) expect(screen.getByTestId(`probe-${i}`).textContent).toBe('resolved:false');
      });
      expect(asks()).toBe(2);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('discards a grant read before a refusal, including the first pending read', async () => {
    let answer;
    requestMock.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    requestMock.mockResolvedValue({ employee: null });
    renderMany(client);
    await waitFor(() => expect(asks()).toBe(1));
    await act(async () => { invalidatePermissionCache(); invalidatePermissionCache(); });
    await waitFor(() => expect(asks()).toBe(2));
    await act(async () => { answer({ employee: { effectivePermissions: ['orders.view'] } }); });
    await waitFor(() => expect(screen.getByTestId('probe-0').textContent).toBe('resolved:false'));
  });

  it('rechecks stale rights when workers return to a mounted tab or reopen a page', async () => {
    const first = renderMany(client);
    await waitFor(() => expect(screen.getByTestId('probe-1').textContent).toBe('resolved:true'));
    const age = () => client.getQueryCache().find({ queryKey: rightsKey('biz-1', 'user-emp') })
      .setState({ dataUpdatedAt: Date.now() - 60_000 });
    requestMock.mockResolvedValue({ employee: null });
    age();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screen.getByTestId('probe-1').textContent).toBe('resolved:false'));
    first.unmount();
    age();
    requestMock.mockResolvedValue({ employee: { effectivePermissions: ['orders.view'] } });
    renderMany(client);
    await waitFor(() => expect(screen.getByTestId('probe-1').textContent).toBe('resolved:true'));
    expect(asks()).toBe(3);
  });

  it('a role label cannot restore revoked rights and a later network failure cannot reopen a refused page', async () => {
    requestMock.mockResolvedValue({ employee: { role: 'OWNER', effectivePermissions: [] } });
    render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={{ user: { id: 'staff' }, bizProfile: { id: 'biz-1', userId: 'owner' } }}>
          <Probe id="worker" />
          <PermissionGate permission="orders.view" area="Orders"><span>Order data</span></PermissionGate>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('probe-worker').textContent).toBe('resolved:false'));
    expect(screen.queryByText('Order data')).toBeNull();
    requestMock.mockRejectedValue(new Error('offline'));
    await act(async () => { invalidatePermissionCache(); });
    await waitFor(() => expect(screen.getByTestId('probe-worker').textContent).toBe('unavailable:false'));
    expect(screen.queryByText('Order data')).toBeNull();
  });
});
